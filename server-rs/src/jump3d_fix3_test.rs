use super::ball_stand_test::{place, room_feel};
use super::predict::Pred;
use super::predict_j3_test::j3_map;
use super::j3_page_test::{floor_row, page_fix};
use super::{base, Room, PHASE_PLAYING};
use crate::sim::KEY_RIGHT;
use serde_json::{json, Value};

const KEY_JUMP: u32 = 128;
type Row = [u64; 8];

fn row(room: &Room, h: i32) -> Row {
    let b = room.sim.body(h);
    let a = room.sim.ground.as_ref().and_then(|g| g.air.get(&h).copied()).unwrap_or_default();
    [b.px, b.py, b.angle, b.vx, b.vy, b.w, a.z, a.vz].map(f64::to_bits)
}
fn first_diff<T: PartialEq>(a: &[T], b: &[T]) -> Option<usize> {
    a.iter().zip(b).position(|(x, y)| x != y).or(if a.len() != b.len() { Some(a.len().min(b.len())) } else { None })
}
fn step0(room: &mut Room, k: u32) {
    for p in room.players.iter_mut() {
        p.keys = 0;
    }
    room.players[0].keys = k;
    room.step();
}
fn jumped(rule: u32) -> Room {
    let mut room = room_feel(0.0, &[1, 2], json!({ "jump3d": rule }), 6);
    place(&mut room, 0, 4.5, 8.5, 0.0, 0.0);
    place(&mut room, 1, 18.5, 3.5, 0.0, 0.0);
    for t in 0..4 {
        step0(&mut room, if t < 2 { KEY_JUMP } else { 0 });
    }
    assert!(room.flying(0), "in the air at t4 (rule {rule})");
    room
}

#[test]
fn j3fix_moved_by_the_room_in_the_air() {
    let mut room = jumped(1);
    let h = room.players[0].h;
    room.sim.set_transform(h, 10.5, 12.5, 0.0);
    room.sim.set_velocity(h, 0.0, 0.0);
    step0(&mut room, 0);
    let b = room.sim.body(h);
    eprintln!("j3fix moved: ({:.4}, {:.4}) flying {} engine {}", b.px, b.py, room.flying(0), room.j3_air(0));
    assert!((b.px - 10.5).abs() < 0.01 && (b.py - 12.5).abs() < 0.01, "where the room put it ({:.4}, {:.4})", b.px, b.py);
    assert!(!room.flying(0) && !room.j3_air(0) && !room.sim.bodies[h as usize].air3d, "on the floor");
    assert!(room.eng.as_ref().unwrap().airborne(h).is_none());
    // (the control: a never-jumped ball put at the same spot the same tick, then both rolled)
    let mut c = room_feel(0.0, &[1, 2], json!({ "jump3d": 1 }), 6);
    place(&mut c, 0, 4.5, 8.5, 0.0, 0.0);
    place(&mut c, 1, 18.5, 3.5, 0.0, 0.0);
    for _ in 0..4 {
        step0(&mut c, 0);
    }
    let hc = c.players[0].h;
    let ang = room.sim.body(h).angle;
    c.sim.set_transform(hc, 10.5, 12.5, ang);
    c.sim.set_velocity(hc, 0.0, 0.0);
    c.sim.set_angular_velocity(hc, room.sim.body(h).w);
    step0(&mut c, 0);
    let (mut a, mut d) = (vec![], vec![]);
    for _ in 0..40 {
        step0(&mut room, KEY_RIGHT);
        step0(&mut c, KEY_RIGHT);
        a.push(room.sim.body(h).px);
        d.push(c.sim.body(hc).px);
    }
    eprintln!("j3fix moved: rolled {:.4} vs control {:.4}", a[39] - 10.5, d[39] - 10.5);
    assert!(a[39] - 10.5 > 0.3 && (a[39] - d[39]).abs() < 0.05, "rolls as the control");
}

fn pbase(rule: u32) -> Value {
    base::game(&json!({ "map": j3_map(), "isPrivate": true, "settings": { "bots": false, "rules": { "jump3d": rule } } }))
}

/// server room vs page predictor on j3_map with a 22-tick replay after every tick, corrected as the page corrects
/// (j3_page_test.rs page_fix: the height row only where the page's world differs from the predictor's newest row)
fn room_vs_pred(name: &str, start: (f64, f64), rule: u32, flip: Option<usize>, keys: fn(usize) -> u32, ns: usize) -> (usize, Option<usize>, Option<usize>) {
    super::j3_page_test::room_vs_pred(name, start, rule, flip, keys, ns, 22)
}

#[test]
fn j3fix_page_vs_server_flips_with_height() {
    let k = |t: usize| KEY_RIGHT | if t < 2 || (14..16).contains(&t) || (60..62).contains(&t) { KEY_JUMP } else { 0 };
    let (a, d, b) = room_vs_pred("rule off at t8 mid-flight", (8.5, 9.5), 1, Some(8), k, 120);
    assert!(a > 0 && d.is_none() && b.is_none(), "q4b");
    let (a, d, b) = room_vs_pred("rule on at t6 mid-hop", (8.5, 9.5), 0, Some(6), k, 120);
    assert!(a > 0 && d.is_none() && b.is_none(), "q4c");
}

/// item 2: the rule turned on mid-game, a jump within the next 22 ticks: every replay after it rewinds across the
/// engine's first tick; page = server tick by tick
#[test]
fn j3fix_page_vs_server_rule_on_then_jump() {
    for (on_at, jump_at) in [(5usize, 6usize), (10, 20), (3, 24)] {
        let (a, d, b) = match (on_at, jump_at) {
            (5, 6) => room_vs_pred("on t5 jump t6", (8.5, 9.5), 0, Some(5), |t| KEY_RIGHT | if (6..8).contains(&t) { KEY_JUMP } else { 0 }, 80),
            (10, 20) => room_vs_pred("on t10 jump t20", (8.5, 9.5), 0, Some(10), |t| KEY_RIGHT | if (20..22).contains(&t) { KEY_JUMP } else { 0 }, 80),
            _ => room_vs_pred("on t3 jump t24", (8.5, 9.5), 0, Some(3), |t| KEY_RIGHT | if (24..26).contains(&t) { KEY_JUMP } else { 0 }, 80),
        };
        assert!(a > 0 && d.is_none() && b.is_none(), "on t{on_at} jump t{jump_at}");
    }
}

#[test]
fn j3fix_rewind_across_the_engines_first_tick() {
    let map = j3_map();
    let go = |rewind: bool, height: bool| -> Vec<Row> {
        let mut p = Pred::open(&map, &pbase(0));
        p.jump3d(false);
        p.ball(1, 1);
        p.set(1, true, 8.5, 9.5, 0.0, 0.0, 0.0, 0.0);
        let h = p.room.players[0].h;
        let damping = p.room.sim.bodies[h as usize].damping;
        let t0 = 100u32;
        let keys = |t: u32| KEY_RIGHT | if (6..8).contains(&t) { KEY_JUMP } else { 0 };
        let mut rows = vec![];
        for t in 0..12u32 {
            if t == 5 {
                p.jump3d(true);
            }
            p.keys(1, keys(t), 0);
            p.step(t0 + t, PHASE_PLAYING);
            rows.push(row(&p.room, h));
        }
        if rewind {
            let s = rows[2].map(f64::from_bits);
            p.jump3d(false);
            // (as the page corrects: the height row only if the page's newest differs from the floor's, j3_page_test.rs)
            let sent = page_fix(&mut p, 1, true, [s[0], s[1], s[2], s[3], s[4], s[5]], floor_row(damping, false));
            assert_eq!(sent, height, "the page sends the floor's row: its newest flies");
            rows.truncate(3);
            for t in 3..12u32 {
                if t == 5 {
                    p.jump3d(true);
                }
                p.keys(1, keys(t), 0);
                p.step(t0 + t, PHASE_PLAYING);
                rows.push(row(&p.room, h));
            }
        }
        for t in 12..80u32 {
            p.keys(1, keys(t), 0);
            p.step(t0 + t, PHASE_PLAYING);
            rows.push(row(&p.room, h));
        }
        rows
    };
    let straight = go(false, false);
    // (the page's newest at t11 is in the air, so the page sends the floor's row: the case without it is not the page's)
    for height in [true] {
        let d = first_diff(&straight, &go(true, height));
        eprintln!("j3fix q5 height {height}: first differing {d:?}");
        assert_eq!(d, None, "rewind across the engine's first tick (height {height})");
    }
}

/// the page's correction of a flight keeps it flying: the page mispredicts (no Right for 3 ticks of the flight),
/// then is set to the server's row of t8 (place and height) and steps on; from there it equals the server bit for bit.
/// (one floor world a thread: the server's run first, then the page's)
#[test]
fn j3fix_correction_keeps_the_flight() {
    let map = j3_map();
    let keys = |t: u32| KEY_RIGHT | if t < 2 { KEY_JUMP } else { 0 };
    let t0 = 100u32;
    let run = |fix: Option<&(Row, crate::room::air::Air, f64)>| -> (Vec<Row>, Option<(Row, crate::room::air::Air, f64)>) {
        let mut p = Pred::open(&map, &pbase(1));
        p.jump3d(true);
        p.ball(1, 1);
        p.set(1, true, 8.5, 9.5, 0.0, 0.0, 0.0, 0.0);
        let h = p.room.players[0].h;
        let mut rows = vec![];
        let mut at8 = None;
        for t in 0..60u32 {
            let k = if fix.is_some() && (4..7).contains(&t) { 0 } else { keys(t) };
            p.keys(1, k, 0);
            p.step(t0 + t, PHASE_PLAYING);
            rows.push(row(&p.room, h));
            if t == 8 {
                assert!(p.room.j3_air(0), "flying at t8");
                at8 = Some((rows[8], p.room.sim.ground.as_ref().unwrap().air_of(h), p.room.sim.bodies[h as usize].damping));
                if let Some((w, a, dmp)) = fix {
                    assert_ne!(rows[8], *w, "the page mispredicted");
                    let w = w.map(f64::from_bits);
                    // (no height row: the page mispredicted the level speed only, its height is the server's)
                    assert!(!page_fix(&mut p, 1, true, [w[0], w[1], w[2], w[3], w[4], w[5]], (w[6], w[7], a.sf, a.up, *dmp, false)), "no height row");
                }
            }
            if t == 9 {
                assert!(p.room.j3_air(0), "still flying at t9");
            }
        }
        (rows, at8)
    };
    let (server, at8) = run(None);
    let (page, _) = run(at8.as_ref());
    let d = first_diff(&server[9..], &page[9..]);
    eprintln!("j3fix correction: first differing after it {:?}", d.map(|k| k + 9));
    assert_eq!(d, None, "the corrected flight equals the server's");
}

/// the lab box of portal_sit_test.rs (24 x 16, open floor), `c` put at (4, 7); a portal 'p' gets its pair at (14, 7)
fn tile_map(c: char) -> Value {
    let w = 24;
    let mut rows: Vec<Vec<char>> = vec!["#".repeat(w).chars().collect()];
    for y in 1..15 {
        let mut r: Vec<char> = format!("#{}#", ".".repeat(w - 2)).chars().collect();
        if y == 7 {
            r[4] = c;
            if c == 'p' {
                r[14] = 'p';
            }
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
    rows.push("#".repeat(w).chars().collect());
    let tiles: Vec<String> = rows.into_iter().map(|r| r.into_iter().collect()).collect();
    let mut m = json!({ "id": "tile-lab", "name": "Tile lab", "author": "test", "mode": "ctf", "tiles": tiles, "jump": true });
    if c == 'p' {
        m["portals"] = json!([[[4, 7], [14, 7]]]);
    }
    m
}
fn tile_room(c: char, rule: u32) -> Room {
    let m = tile_map(c);
    let rules = json!({ "jump3d": rule });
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
    place(&mut room, 1, 18.5, 12.5, 0.0, 0.0);
    room
}

/// item 5: a ball jumping over a portal, a boost and a gate (rolling right at 3 tiles/s from x 2, jump at once, the
/// tile under its flight), rule on against rule off: the same outcome (a portal's jump taken or not, the end within
/// its end reported), back on the floor, its keys moving it. Right held in the air too: the engine's air control (keys read,
/// kept) against today's hop (keys not read); without Right in the air (w30, finding w29 A) the path tick by tick as
/// the control's within 1e-4 (the air's drag is the hop's)
#[test]
fn j3fix_tiles_under_a_flight() {
    for (c, air_keys) in [('p', true), ('o', true), ('h', true), ('p', false), ('o', false), ('h', false)] {
        let mut path = vec![];
        for rule in [1u32, 0] {
            let mut room = tile_room(c, rule);
            let h = room.players[0].h;
            place(&mut room, 0, 2.0, 7.5, 3.0, 0.0);
            room.sim.set_angular_velocity(h, 0.0);
            let mut p = vec![];
            let mut air = 0;
            for t in 0..120 {
                let right = if air_keys || !room.flying(0) { KEY_RIGHT } else { 0 };
                step0(&mut room, right | if t < 2 { KEY_JUMP } else { 0 });
                air += room.flying(0) as u32;
                let b = room.sim.body(room.players[0].h);
                p.push((b.px, b.py));
            }
            assert!(air > 10, "tile {c} rule {rule}: it flew ({air} ticks)");
            assert!(!room.flying(0) && room.players[0].alive, "tile {c} rule {rule}: back on the floor");
            if rule == 1 {
                assert!(room.eng.as_ref().unwrap().air.is_empty() && !room.sim.bodies[h as usize].air3d);
            }
            eprintln!("j3fix tile {c} rule {rule}: {air} ticks in the air, at t40 ({:.3}, {:.3}), end ({:.3}, {:.3})", p[40].0, p[40].1, p[119].0, p[119].1);
            path.push(p);
        }
        // (a portal's jump: a move over 5 tiles in one tick; it may come a tick apart, the flights' drags differ)
        let jumped = |p: &[(f64, f64)]| p.windows(2).any(|w| (w[1].0 - w[0].0).abs() > 5.0);
        let end = ((path[0][119].0 - path[1][119].0).powi(2) + (path[0][119].1 - path[1][119].1).powi(2)).sqrt();
        let most = path[0].iter().zip(&path[1]).map(|(a, b)| (a.0 - b.0).hypot(a.1 - b.1)).fold(0.0, f64::max);
        eprintln!("j3fix tile {c} air keys {air_keys}: portal jump {} / control {}; ends {end:.4} apart, at most {most:.4} on the way", jumped(&path[0]), jumped(&path[1]));
        assert!(jumped(&path[0]) == jumped(&path[1]) && jumped(&path[0]) == (c == 'p'), "tile {c}: as the rule-off control");
        // (Right held in the air: the engine reads it (air control, kept), today's hop does not: the ends differ by that
        // alone (w30, box 1: p 1.55, o 0.14, h 2.17 tiles); the outcome is compared, the distance only reported)
        assert!(air_keys || most < 1e-4, "tile {c}: without keys in the air, as the rule-off control ({end}, {most})");
    }
}

/// item 5: a ball in the air kicked (removed) or sent to spectate, rule on against rule off: no flight left, the other
/// ball's 60 ticks of play after bit for bit the control's
#[test]
fn j3fix_kick_and_spectate_in_the_air() {
    type Act = fn(&mut Room);
    let acts: [(&str, Act); 2] = [("kick", |r| r.remove_player(0)), ("spectate", |r| r.set_team_why(0, 0, true, Some("away")))];
    for (name, act) in acts {
        let mut tr = vec![];
        for rule in [1u32, 0] {
            let mut room = jumped(rule);
            act(&mut room);
            let mut t = vec![];
            for k in 0..60 {
                step0(&mut room, 0);
                if let Some(e) = room.eng.as_ref() {
                    if k > 1 {
                        assert!(e.air.is_empty(), "{name}: no flight left");
                    }
                }
                let q = room.players.iter().find(|p| p.team == 2).expect("the other ball");
                let b = room.sim.body(q.h);
                t.push([b.px, b.py, b.vx, b.vy].map(f64::to_bits));
            }
            tr.push(t);
        }
        let d = first_diff(&tr[0], &tr[1]);
        eprintln!("j3fix {name}: first differing from the rule-off control {d:?}");
        assert_eq!(d, None, "{name}");
    }
}
