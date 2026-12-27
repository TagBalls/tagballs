//! The gravity league's map options (room-14a; tests only, a child of predict_grav.rs): a map's own jump count
//! (MapDef.jumps, grav-jumps, gravity.rs), instant pads (MapDef.padInstant, pad-instant, pads.rs) and wall jump off
//! (MapDef.wallJump false), each with its control (the option missing: today's play), and the page's predictor against
//! the Room on a jump-count case. GRAVOPTS lines print the numbers (`cargo test grav_opts -- --nocapture`).
use super::{footing_of, jump_out};
use crate::room::ball_stand_test::place;
use crate::room::gravity::PU_TRIPLE;
use crate::room::predict::Pred;
use crate::room::{base, Event, FeatKind, Room, PHASE_PLAYING};
use crate::sim::{KEY_LEFT, KEY_UP};
use serde_json::{json, Value};

const R: f64 = 0.475;
const FLOOR: f64 = 15.0;

/// a room playing `map` (private, no bots), one player per team in `teams`, playing
fn room_on(map: &Value, teams: &[u8]) -> Room {
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": {} } }));
    b["players"] = Value::Array(teams.iter().enumerate().map(|(k, t)| json!({ "name": format!("P{k}"), "team": t })).collect());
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
/// the stand lab (24 by 16, a floor at row 15, gravity 11), 40 rows tall so many jumps never reach the ceiling
fn tall(jumps: Option<i64>, wall_jump: bool) -> Value {
    let mut rows = vec!["#".repeat(24)];
    for y in 1..39 {
        let mut r: Vec<char> = format!("#{}#", ".".repeat(22)).chars().collect();
        if y == 38 {
            r[2] = 'r';
            r[21] = 'b';
            r[3] = 'R';
            r[20] = 'B';
        }
        rows.push(r.into_iter().collect());
    }
    rows.push("#".repeat(24));
    let mut m = json!({ "id": "jumps-lab", "name": "Jumps lab", "author": "test", "mode": "ctf", "gravity": 11, "tiles": rows });
    if let Some(n) = jumps {
        m["jumps"] = n.into();
    }
    if !wall_jump {
        m["wallJump"] = false.into();
    }
    m
}
const TALL_FLOOR: f64 = 39.0;
/// a held jump (20 ticks: about 1.6 s in the air), then `presses - 1` fresh presses of up (3 ticks held of every 8) while
/// in the air, from the floor, standing still in the middle; the Room's ground and air jumps done
fn jumps_done(jumps: Option<i64>, triple: bool, presses: usize) -> (u64, u64) {
    let map = tall(jumps, true);
    let mut room = room_on(&map, &[1]);
    place(&mut room, 0, 12.5, TALL_FLOOR - R - 0.001, 0.0, 0.0);
    for _ in 0..30 {
        room.players[0].keys = 0;
        room.step();
    }
    if triple {
        room.players[0].pu[PU_TRIPLE] = room.tick + 100_000;
    }
    for _ in 0..5 {
        room.players[0].keys = 0;
        room.step();
    }
    let c0 = room.grav.as_ref().unwrap().counts;
    for k in 0..(presses * 8 + 200) {
        room.players[0].keys = if k < 20 || (k >= 24 && k < 24 + (presses - 1) * 8 && k % 8 < 3) { KEY_UP } else { 0 };
        room.step();
    }
    let c = room.grav.as_ref().unwrap().counts;
    (c[0] - c0[0], c[1] - c0[1])
}

#[test]
fn grav_opts_jump_counts() {
    // (7 presses: the ground jump, then air jumps as the count allows; Triple Jump one more on any count, none needed with
    // no limit)
    let cases: [(Option<i64>, bool, u64, u64); 16] = [
        (None, false, 1, 1),
        (Some(0), false, 0, 0),
        (Some(1), false, 1, 0),
        (Some(2), false, 1, 1),
        (Some(3), false, 1, 2),
        (Some(4), false, 1, 3),
        (Some(5), false, 1, 4),
        (Some(-1), false, 1, 6),
        (None, true, 1, 2),
        (Some(0), true, 0, 0),
        (Some(1), true, 1, 1),
        (Some(2), true, 1, 2),
        (Some(3), true, 1, 3),
        (Some(5), true, 1, 5),
        (Some(-1), true, 1, 6),
        // (a hostile count: read as missing)
        (Some(9), false, 1, 1),
    ];
    for (n, tri, g, a) in cases {
        let got = jumps_done(n, tri, 7);
        eprintln!("GRAVOPTS jumps {n:?} triple {tri}: ground {} air {} (want {g} {a})", got.0, got.1);
        assert_eq!(got, (g, a), "jumps {n:?} triple {tri}");
    }
}

/// a ball falling down the left wall, pressing into it and pressing up now and then: wall kicks and air jumps
fn wall_run(jumps: Option<i64>, wall_jump: bool) -> (u64, u64) {
    let map = tall(jumps, wall_jump);
    let mut room = room_on(&map, &[1]);
    place(&mut room, 0, 1.0 + R + 0.01, 10.0, 0.0, 0.0);
    let c0 = (room.grav.as_ref().unwrap().counts, room.grav.as_ref().unwrap().wj_counts);
    for k in 0..90 {
        room.players[0].keys = KEY_LEFT | if k % 10 < 3 && k > 5 { KEY_UP } else { 0 };
        room.step();
    }
    let g = room.grav.as_ref().unwrap();
    (g.wj_counts[0] - c0.1[0], g.counts[1] - c0.0[1])
}

#[test]
fn grav_opts_wall_jump_combines() {
    // (wall jump on: kicks off the wall whatever the count; off: none, and the count alone decides the air jumps)
    let on1 = wall_run(Some(1), true);
    let off1 = wall_run(Some(1), false);
    let off3 = wall_run(Some(3), false);
    let off_none = wall_run(None, false);
    let offu = wall_run(Some(-1), false);
    eprintln!("GRAVOPTS wall: jumps 1 on {on1:?}, jumps 1 off {off1:?}, jumps 3 off {off3:?}, missing off {off_none:?}, no limit off {offu:?} (kicks, air jumps)");
    assert!(on1.0 > 0, "wall jump on kicks: {on1:?}");
    assert_eq!(off1, (0, 0));
    assert_eq!(off3, (0, 2));
    assert_eq!(off_none, (0, 1));
    assert_eq!(offu.0, 0);
    assert!(offu.1 >= 5, "no limit: every fresh press in the air: {offu:?}");
}

/// the page's predictor put back `lag` ticks before every tick and replayed (as ball_stand_pred.rs), against the Room:
/// the furthest the replay's end was from the Room's (tiles)
fn pred_far(jumps: Option<i64>, lag: usize) -> f64 {
    let map = tall(jumps, true);
    let mut room = room_on(&map, &[1]);
    place(&mut room, 0, 12.5, TALL_FLOOR - R - 0.001, 0.0, 0.0);
    for _ in 0..30 {
        room.players[0].keys = 0;
        room.step();
    }
    let id = room.players[0].id;
    let order = vec![id];
    let keys = |k: usize| if k < 7 * 8 && k % 8 < 3 { KEY_UP } else { 0 };
    // (tick, place, jump state, footing) after each step
    let snap = |r: &Room| {
        let b = r.sim.body(r.players[0].h);
        let mut j = vec![];
        jump_out(&r.players[0].gj.jump, &mut j);
        let f = footing_of(r, r.players[0].h, &order);
        (r.tick, [b.px, b.py, b.angle, b.vx, b.vy, b.w], j, (f.0, f.1, f.4))
    };
    let mut want = vec![snap(&room)];
    for k in 1..=160 {
        room.players[0].keys = keys(k);
        room.step();
        want.push(snap(&room));
    }
    let base: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": {} } }));
    let mut p = Pred::open(&map, &base);
    p.ball(id, 1);
    let mut far: f64 = 0.0;
    for t in 1..want.len() {
        let k0 = if t == 1 { 1 } else { t.saturating_sub(lag).max(2) };
        let st = &want[k0 - 1];
        let v = st.1;
        p.set(id, true, v[0], v[1], v[2], v[3], v[4], v[5]);
        p.jump(id, &st.2);
        p.ground_hint(id, k0 > 1, st.3 .0, st.3 .1, st.3 .2);
        for k in k0..=t {
            p.keys(id, keys(k), 0);
            p.step(want[k].0, PHASE_PLAYING);
        }
        let b = p.room.sim.body(p.room.players[0].h);
        far = far.max((b.px - want[t].1[0]).hypot(b.py - want[t].1[1]));
    }
    far
}

#[test]
fn grav_opts_predictor_agrees() {
    // (the page's predictor reads the map's count, the same code: every replay ends where the Room's ball is; the
    // control: the predictor on the same map without the count, replaying the Room's 5-jump run, ends far off)
    for lag in [0, 2, 5] {
        let f = pred_far(Some(5), lag);
        let fu = pred_far(Some(-1), lag);
        let f0 = pred_far(Some(0), lag);
        eprintln!("GRAVOPTS predictor lag {lag}: jumps 5 off by {f:.6}, no limit {fu:.6}, 0 jumps {f0:.6} tiles");
        assert!(f < 1e-6 && fu < 1e-6 && f0 < 1e-6, "lag {lag}: {f} {fu} {f0}");
    }
}

#[test]
fn grav_opts_predictor_control() {
    // (control: the Room plays 5 jumps, the predictor's map says nothing: the replays go wrong)
    let map5 = tall(Some(5), true);
    let map2 = tall(None, true);
    let mut room = room_on(&map5, &[1]);
    place(&mut room, 0, 12.5, TALL_FLOOR - R - 0.001, 0.0, 0.0);
    for _ in 0..30 {
        room.players[0].keys = 0;
        room.step();
    }
    let id = room.players[0].id;
    let st0 = { let b = room.sim.body(room.players[0].h); [b.px, b.py, b.angle, b.vx, b.vy, b.w] };
    let mut j0 = vec![];
    jump_out(&room.players[0].gj.jump, &mut j0);
    let keys = |k: usize| if k < 7 * 8 && k % 8 < 3 { KEY_UP } else { 0 };
    let base: Value = base::game(&json!({ "map": map2, "isPrivate": true, "settings": { "bots": false, "rules": {} } }));
    let mut p = Pred::open(&map2, &base);
    p.ball(id, 1);
    p.set(id, true, st0[0], st0[1], st0[2], st0[3], st0[4], st0[5]);
    p.jump(id, &j0);
    let mut far: f64 = 0.0;
    for k in 1..=100 {
        room.players[0].keys = keys(k);
        room.step();
        p.keys(id, keys(k), 0);
        p.step(room.tick, PHASE_PLAYING);
        let (a, b) = (p.room.sim.body(p.room.players[0].h), room.sim.body(room.players[0].h));
        far = far.max((a.px - b.px).hypot(a.py - b.py));
    }
    eprintln!("GRAVOPTS predictor control: off by up to {far:.3} tiles");
    assert!(far > 1.0, "the control saw nothing: {far}");
}

/// a top-down lab: 20 by 12, `cells` features set in the floor (x, y, char), padInstant `inst`, tileRest for each
fn lab(cells: &[(usize, usize, char)], inst: bool, rest: Option<f64>) -> Value {
    let mut rows: Vec<Vec<char>> = (0..12).map(|y| if y == 0 || y == 11 { vec!['#'; 20] } else { let mut r = vec!['.'; 20]; r[0] = '#'; r[19] = '#'; r }).collect();
    rows[5][2] = 'r';
    rows[5][17] = 'b';
    for &(x, y, c) in cells {
        rows[y][x] = c;
    }
    let mut m = json!({ "id": "pads-lab", "name": "Pads lab", "author": "test", "mode": "ctf", "tiles": rows.iter().map(|r| r.iter().collect::<String>()).collect::<Vec<_>>() });
    if inst {
        m["padInstant"] = true.into();
    }
    if let Some(r) = rest {
        let mut t = serde_json::Map::new();
        for &(x, y, c) in cells {
            if matches!(c, 'o' | '@' | '%') {
                t.insert(format!("{x},{y}"), r.into());
            }
        }
        m["tileRest"] = Value::Object(t);
    }
    m
}
fn count(room: &Room, f: fn(&Event) -> bool) -> usize {
    room.events.iter().filter(|e| f(e)).count()
}
fn is_bomb(e: &Event) -> bool {
    matches!(e, Event::Bomb { .. })
}
fn is_boost(e: &Event) -> bool {
    matches!(e, Event::Boost { .. })
}
fn is_feat(e: &Event) -> bool {
    matches!(e, Event::Feat { .. })
}

/// a ball held in a one-tile pocket on a bomb for `n` ticks: bomb events, feature events
fn pocket(inst: bool, rest: Option<f64>, n: usize) -> (usize, usize) {
    let cells = [(9, 4, '#'), (9, 6, '#'), (8, 5, '#'), (10, 5, '#'), (8, 4, '#'), (10, 4, '#'), (8, 6, '#'), (10, 6, '#'), (9, 5, '@')];
    let map = lab(&cells, inst, rest);
    let mut room = room_on(&map, &[1]);
    place(&mut room, 0, 9.5, 5.5, 0.0, 0.0);
    let (mut b, mut f) = (0, 0);
    for _ in 0..n {
        room.players[0].keys = 0;
        room.step();
        b += count(&room, is_bomb);
        f += count(&room, is_feat);
    }
    (b, f)
}

#[test]
fn grav_opts_resting_on_a_pad() {
    // (instant: the bomb goes off once as the ball comes onto it, and not again while it stays; no feature events. The
    // control: a 0 s timer of its own, before pad-instant, goes off every other tick; the default comes back in 30 s)
    let inst = pocket(true, None, 300);
    let inst0 = pocket(true, Some(0.0), 300);
    let old0 = pocket(false, Some(0.0), 300);
    let dflt = pocket(false, None, 300);
    let own = pocket(true, Some(2.0), 300);
    eprintln!("GRAVOPTS resting on a bomb 300 ticks (bombs, feature events): instant {inst:?}, instant with 0 s {inst0:?}, 0 s without {old0:?}, default {dflt:?}, instant with its own 2 s {own:?}");
    assert_eq!(inst, (1, 0));
    assert_eq!(inst0, (1, 0));
    assert!(old0.0 > 100, "control: {old0:?}");
    assert_eq!(dflt.0, 1);
    // (its own 2 s: back 120 ticks after each, so 3 in 300 ticks, as without padInstant)
    assert_eq!(own.0, 3, "its own timer kept: {own:?}");
}

#[test]
fn grav_opts_boost_again() {
    // (a ball boosted, then put back on the pad a second later: instant boosts it again; default, the pad is down)
    let run = |inst: bool| {
        let map = lab(&[(9, 5, 'o')], inst, None);
        let mut room = room_on(&map, &[1]);
        let mut n = 0;
        for k in 0..3 {
            place(&mut room, 0, 8.6, 5.5, 2.0, 0.0);
            for _ in 0..60 {
                room.players[0].keys = 0;
                room.step();
                n += count(&room, is_boost);
            }
            let _ = k;
        }
        n
    };
    let (a, b) = (run(true), run(false));
    eprintln!("GRAVOPTS boost thrice a second apart: instant {a}, default {b}");
    assert_eq!((a, b), (3, 1));
}

#[test]
fn grav_opts_pad_cap() {
    // (a hostile map: 4 by 4 blocks of boosts, a ball at each block's middle touching 4 at once; 10 balls: 40 boosts
    // wanted in one tick, PAD_CAP 24 go off, no tick more; the rest on the next ticks while a ball is still on them)
    let mut cells = vec![];
    let spots: Vec<(usize, usize)> = (0..10).map(|k| (2 + (k % 5) * 3, 2 + (k / 5) * 5)).collect();
    for &(x, y) in &spots {
        for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
            cells.push((x + dx, y + dy, 'o'));
        }
    }
    let map = lab(&cells, true, None);
    let mut room = room_on(&map, &[1, 2, 1, 2, 1, 2, 1, 2, 1, 2]);
    for (i, &(x, y)) in spots.iter().enumerate() {
        place(&mut room, i, x as f64 + 1.0, y as f64 + 1.0, 0.0, 0.0);
    }
    let mut most = 0;
    let mut first = None;
    let mut all = 0;
    for _ in 0..30 {
        for p in room.players.iter_mut() {
            p.keys = 0;
        }
        room.step();
        let n = count(&room, is_boost);
        if n > 0 && first.is_none() {
            first = Some(n);
        }
        most = most.max(n);
        all += n;
    }
    eprintln!("GRAVOPTS cap: first tick {first:?} boosts, most in a tick {most}, all {all} (cap {})", crate::room::pads::PAD_CAP);
    assert_eq!(first, Some(crate::room::pads::PAD_CAP as usize));
    assert!(most <= crate::room::pads::PAD_CAP as usize);
}

#[test]
fn grav_opts_instant_orb() {
    // (an orb under a resting ball: taken once as it rolls in, back the next tick, not taken again while it rests)
    let map = lab(&[(9, 5, '%')], true, None);
    let mut room = room_on(&map, &[1]);
    let fi = room.feats.iter().position(|f| f.kind == FeatKind::Powerup).unwrap();
    // (the orb's first spawn)
    for _ in 0..4000 {
        if room.feats[fi].s != 0 {
            break;
        }
        room.step();
    }
    assert!(room.feats[fi].s != 0, "no orb");
    place(&mut room, 0, 9.5, 5.5, 0.0, 0.0);
    let mut took = 0;
    let mut up_after = 0;
    for _ in 0..120 {
        room.players[0].keys = 0;
        let had = room.feats[fi].s;
        room.step();
        if had != 0 && room.feats[fi].s == 0 {
            took += 1;
        }
        if room.feats[fi].s != 0 {
            up_after += 1;
        }
    }
    eprintln!("GRAVOPTS orb: taken {took}, up {up_after} of 120 ticks");
    assert_eq!(took, 1);
    assert!(up_after >= 118);
}

#[test]
fn grav_opts_hostile_values() {
    // (the room's custom map check: only 0 to 5 or -1 jumps, padInstant true; anything else keeps the map out, as a room
    // before them keeps out every such map)
    let ok = |k: &str, v: Value| {
        let mut m = tall(None, true);
        m[k] = v;
        crate::room::rotations::playable(&m)
    };
    let base = tall(None, true);
    assert!(crate::room::rotations::playable(&base), "the lab map plays: {:?}", crate::room::custom::map_problem(&base));
    for v in [json!(0), json!(1), json!(5), json!(-1), json!(3)] {
        assert!(ok("jumps", v.clone()), "jumps {v}");
    }
    for v in [json!(6), json!(-2), json!(2.5), json!("3"), json!(true), json!(1e9), json!([1])] {
        assert!(!ok("jumps", v.clone()), "jumps {v}");
    }
    assert!(ok("padInstant", json!(true)));
    // (an empty value, false, {} or "", counts as left out, as for every key: playable_as empty; a room before
    // pad-instant takes padInstant false the same way, and the site asks for the feature only for true)
    assert!(ok("padInstant", json!(false)), "padInstant false is left out");
    for v in [json!(1), json!("yes"), json!("true")] {
        assert!(!ok("padInstant", v.clone()), "padInstant {v}");
    }
}

#[test]
fn grav_opts_bots_on_such_maps() {
    // (bots are not taught the options; they must not stall the room or panic: a game with bots, no limit and instant
    // pads, 3,000 ticks)
    let mut m = tall(Some(-1), false);
    m["padInstant"] = true.into();
    let mut rows: Vec<String> = m["tiles"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().to_string()).collect();
    for (y, x, c) in [(38usize, 6usize, 'o'), (38, 17, '@'), (30, 10, '#'), (30, 11, '#'), (29, 12, 'o')] {
        let mut r: Vec<char> = rows[y].chars().collect();
        r[x] = c;
        rows[y] = r.into_iter().collect();
    }
    m["tiles"] = json!(rows);
    for jumps in [Some(-1), Some(0), Some(1)] {
        let mut mm = m.clone();
        mm["jumps"] = json!(jumps.unwrap());
        let mut b: Value = base::game(&json!({ "map": mm, "isPrivate": true, "settings": { "bots": true, "rules": {} } }));
        b["players"] = json!([]);
        let mut room = Room::from_map(&mm, &b, &[]).expect("map engine");
        room.is_private = true;
        let bots = [room.add_bot(1, "Ann"), room.add_bot(2, "Bob"), room.add_bot(1, "Cy"), room.add_bot(2, "Di")];
        assert!(bots.iter().all(|b| b.is_some()), "bots added");
        room.start_countdown();
        let t0 = std::time::Instant::now();
        for _ in 0..3000 {
            room.step();
        }
        let ms = t0.elapsed().as_millis();
        eprintln!("GRAVOPTS bots jumps {jumps:?}: 3000 ticks in {ms} ms, tick {}, phase {}", room.tick, room.phase);
        assert!(room.tick >= 3000);
    }
}

#[allow(dead_code)]
const _UNUSED: f64 = FLOOR;

/// bomb-spike (bombsave.rs): a ball with a Rolling Bomb rolled onto a spike (or a black hole's middle), then held
/// there: the tick it went off, and the tick it popped (None: not within `n` ticks)
/// a ball held at a spike ('*') or a black hole ('G') holding the powerups `pu` (each for the whole run), its windows set
/// to `gate_pass` ticks from the start: (tick of the first bomb going off, which: blast/freeze/shock; tick of the pop)
fn bomb_at(c: char, pu: &[usize], gate_pass: u32, n: usize) -> (Option<(u32, &'static str)>, Option<u32>, Room) {
    let map = lab(&[(9, 5, c)], false, None);
    let mut room = room_on(&map, &[1]);
    for &k in pu {
        room.players[0].pu[k] = room.tick + 100_000;
    }
    room.players[0].gate_pass = room.tick + gate_pass;
    place(&mut room, 0, 8.0, 5.5, 1.5, 0.0);
    let t0 = room.tick;
    let (mut blast, mut pop) = (None, None);
    for _ in 0..n {
        room.players[0].keys = 0;
        // (held at the spike's edge: pushed back onto it each tick)
        if room.players[0].alive && room.players[0].h >= 0 {
            let b = room.sim.body(room.players[0].h);
            if b.px > 9.05 || b.px < 8.95 || (b.py - 5.5).abs() > 0.05 {
                let (x, y) = (b.px.clamp(8.95, 9.05), 5.5);
                place(&mut room, 0, x, y, 0.0, 0.0);
            }
        }
        room.step();
        for e in &room.events {
            let went = match e {
                Event::Blast { .. } => Some("blast"),
                Event::Freeze { .. } => Some("freeze"),
                Event::Area { kind: "shock", .. } => Some("shock"),
                _ => None,
            };
            if let (Some(w), None) = (went, blast) {
                blast = Some((room.tick - t0, w));
            }
            if matches!(e, Event::Pop { .. }) && pop.is_none() {
                pop = Some(room.tick - t0);
            }
        }
        if pop.is_some() {
            break;
        }
    }
    (blast, pop, room)
}

#[test]
fn bomb_spike_goes_off_and_you_live() {
    use crate::room::{PU_BLAST, PU_FREEZE, PU_SHOCK};
    // (a spike: the Rolling Bomb goes off, no pop for gatePass (60) ticks while held on it, then the pop: the bomb is
    // spent. A black hole's middle the same. The control: no bomb, the pop at once)
    for c in ['*', 'G'] {
        let (b, p, _) = bomb_at(c, &[PU_BLAST], 0, 200);
        let (nb, np, _) = bomb_at(c, &[], 0, 200);
        eprintln!("GRAVOPTS {c} Rolling Bomb (went off, popped; ticks): {b:?} {p:?}; no bomb {nb:?} {np:?}");
        let (b, p) = (b.expect("the bomb goes off"), p.expect("pops once the second is over"));
        assert_eq!(b.1, "blast");
        assert!(p >= b.0 + 60 && p <= b.0 + 62, "{c}: {b:?} {p}");
        assert!(nb.is_none() && np.is_some_and(|p| p < 10), "{c}: {nb:?} {np:?}");
    }
    // (Freeze Bomb and Shock are not the classic rule: their holders pop at a spike as before, the bomb kept)
    for k in [PU_FREEZE, PU_SHOCK] {
        let (b, p, room) = bomb_at('*', &[k], 0, 200);
        eprintln!("GRAVOPTS spike with powerup {k} (went off, popped): {b:?} {p:?}");
        assert!(b.is_none() && p.is_some_and(|p| p < 10), "{k}: {b:?} {p:?}");
        assert!(room.players[0].pu[k] > room.tick, "{k}: kept");
    }
    // (a Rolling Bomb with a Freeze Bomb: the spike sets off the Rolling Bomb itself, the Freeze Bomb is kept)
    let (b, _, room) = bomb_at('*', &[PU_BLAST, PU_FREEZE], 0, 30);
    assert_eq!(b.map(|b| b.1), Some("blast"));
    assert!(room.players[0].pu[PU_FREEZE] > room.tick && room.players[0].pu[PU_BLAST] <= room.tick);
    // (a gate's window alone, as a Freeze Bomb or Shock going off at a gate leaves it, does not cover spikes)
    let (b, p, _) = bomb_at('*', &[], 60, 200);
    assert!(b.is_none() && p.is_some_and(|p| p < 10), "gate window at a spike: {b:?} {p:?}");
    assert_eq!(crate::room::base::game(&json!({ "map": lab(&[], false, None) }))["timing"]["gatePass"], json!(60));
}
