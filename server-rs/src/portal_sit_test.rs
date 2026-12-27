use super::portalsit::{sit_sides, SIT_GAP, STILL_OFF_TRY};
use super::{base, Event, FeatKind, Room, PHASE_PLAYING};
use serde_json::{json, Value};

const W: usize = 24;
const EXIT: (f64, f64) = (14.5, 7.5);

/// the box, with `extra` tiles put in (x, y, char)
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
/// a private game on `m`, playing, `n` balls (red, blue, then red); `rules` the game's (physics 1: the TagBalls set)
fn room_n(m: &Value, rules: Value, n: usize) -> Room {
    let own = rules.as_object().cloned().unwrap_or_default();
    let mut b: Value = base::game(&json!({ "map": m, "isPrivate": true, "settings": { "bots": false, "rules": rules } }));
    b["players"] = Value::Array((0..n).map(|k| json!({ "name": format!("P{k}"), "team": if k % 2 == 0 { 1 } else { 2 } })).collect());
    let teams: Vec<u8> = (0..n).map(|k| if k % 2 == 0 { 1 } else { 2 }).collect();
    let mut room = Room::from_map(m, &b, &teams).expect("map engine");
    room.is_private = true;
    room.set_rules(own);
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
}

/// what one trip did: where P0 came out and its speed, where P1 is and its speed, P1 still holding the flag, P1 popped
#[derive(Debug, Clone, Copy)]
struct Trip {
    out: (f64, f64),
    out_v: (f64, f64),
    sit: (f64, f64),
    sit_v: (f64, f64),
    flag: bool,
    popped: bool,
}
/// P1 takes the red flag, sits at `sit` (its shield off; `others`: more balls held at their spots), P0 goes in at the
/// entrance's middle with speed `v`; the tick it comes out, and `after` ticks later P1's flag and pop
fn trip(room: &mut Room, sit: (f64, f64), v: (f64, f64), others: &[(f64, f64)], after: u32) -> (Trip, bool) {
    let red = feat_at(room, FeatKind::Flag, 2, 2);
    let exit = feat_at(room, FeatKind::Portal, 14, 7);
    for _ in 0..30 {
        put(room, 1, 2.5, 2.5, 0.0, 0.0);
        room.step();
        if room.players[1].carrying == red as i32 {
            break;
        }
    }
    assert_eq!(room.players[1].carrying, red as i32, "P1 holds the red flag");
    room.players[1].shield_until = 0;
    room.players[1].portal_lock = exit as i32;
    put(room, 1, sit.0, sit.1, 0.0, 0.0);
    for (k, &(x, y)) in others.iter().enumerate() {
        put(room, 2 + k, x, y, 0.0, 0.0);
    }
    room.players[0].pw.portal_ready = 0;
    room.players[0].portal_lock = -1;
    put(room, 0, 4.5, 7.5, v.0, v.1);
    let id1 = room.players[1].id;
    room.events.clear();
    room.step();
    let (h0, h1) = (room.players[0].h, room.players[1].h);
    let (b0, b1) = (room.sim.body(h0).clone(), room.sim.body(h1).clone());
    assert!((b0.px - 4.5).abs() > 2.0, "P0 went through the portal");
    let came = room.events.iter().any(|e| matches!(e, Event::Portal { .. }));
    let mut popped = room.events.iter().any(|e| matches!(e, Event::Pop { id, .. } if *id == id1));
    let t = Trip { out: (b0.px, b0.py), out_v: (b0.vx, b0.vy), sit: (b1.px, b1.py), sit_v: (b1.vx, b1.vy), flag: room.players[1].carrying == red as i32, popped };
    for _ in 0..after {
        room.events.clear();
        room.players[1].keys = 0;
        room.players[0].keys = 0;
        room.step();
        popped |= room.events.iter().any(|e| matches!(e, Event::Pop { id, .. } if *id == id1));
    }
    let kept = room.players[1].carrying == red as i32 && !popped;
    (t, came && kept)
}
fn near(a: (f64, f64), b: (f64, f64)) -> bool {
    (a.0 - b.0).abs() < 1e-9 && (a.1 - b.1).abs() < 1e-9
}
/// (a place the world keeps in single precision: 7.5999 reads back as 7.59989977)
fn near32(a: (f64, f64), b: (f64, f64)) -> bool {
    (a.0 - b.0).abs() < 1e-5 && (a.1 - b.1).abs() < 1e-5
}

/// the order tried: the way in by its larger axis, the side its smaller axis leans to, the other, the way back
#[test]
fn sides_by_the_way_in() {
    let (u, d, l, r) = ((0.0, -1.0), (0.0, 1.0), (-1.0, 0.0), (1.0, 0.0));
    assert_eq!(sit_sides(3.0, 0.0), [r, u, d, l]);
    assert_eq!(sit_sides(3.0, 1.0), [r, d, u, l]);
    assert_eq!(sit_sides(-3.0, -1.0), [l, u, d, r]);
    assert_eq!(sit_sides(0.0, -3.0), [u, l, r, d]);
    assert_eq!(sit_sides(1.0, -3.0), [u, r, l, d]);
    assert_eq!(sit_sides(-1.0, 3.0), [d, l, r, u]);
    // (a tie goes up or down; nothing at all: above first)
    assert_eq!(sit_sides(2.0, 2.0), [d, r, l, u]);
    assert_eq!(sit_sides(0.0, 0.0), [u, l, r, d]);
}

/// covered, from each of the four ways in: P0 one tile over on that side (two plain balls and SIT_GAP: 1.0), keeping
/// the speed a trip with nobody there gives; P1 exactly where it sat, a speed of exactly 0, the flag, never popped
#[test]
fn covered_from_four_ways() {
    let d = 0.475 + 0.475 + SIT_GAP;
    for (v, want) in [((3.0, 0.0), (EXIT.0 + d, EXIT.1)), ((-3.0, 0.0), (EXIT.0 - d, EXIT.1)), ((0.0, -3.0), (EXIT.0, EXIT.1 - d)), ((0.0, 3.0), (EXIT.0, EXIT.1 + d))] {
        let mut room = room_n(&sit_map(&[]), json!({}), 2);
        let (t, kept) = trip(&mut room, EXIT, v, &[], 40);
        assert!(near(t.out, want), "{v:?}: P0 out at {:?}, want {want:?}", t.out);
        assert!(near(t.sit, EXIT) && t.sit_v == (0.0, 0.0), "{v:?}: P1 untouched: {:?} {:?}", t.sit, t.sit_v);
        assert!(t.flag && !t.popped && kept, "{v:?}: P1 keeps the flag: {t:?}");
        // (the speed: the same as a trip to an empty exit, where only the place differs)
        let mut empty = room_n(&sit_map(&[]), json!({}), 2);
        let (e, _) = trip(&mut empty, (10.5, 12.5), v, &[], 0);
        assert!(near(e.out, EXIT), "{v:?}: an empty exit's landing, its middle: {:?}", e.out);
        assert!(near(t.out_v, e.out_v), "{v:?}: the trip keeps P0's speed: {:?} against {:?}", t.out_v, e.out_v);
    }
}

/// the edge of covering: 0.0999 tiles off the middle covers (beside, untouched); 0.1001 does not, and 0.15 does not:
/// the shove as before (P0 on the exit's middle, P1 pushed off, and popped: the control that the rule matters)
#[test]
fn almost_covered_shoves() {
    for (off, covered) in [(0.0999, true), (-0.0999, true), (0.1001, false), (0.15, false)] {
        let sit = (EXIT.0, EXIT.1 + off);
        let mut room = room_n(&sit_map(&[]), json!({}), 2);
        let (t, kept) = trip(&mut room, sit, (3.0, 0.0), &[], 40);
        if covered {
            assert!(near(t.out, (EXIT.0 + 0.475 + 0.475 + SIT_GAP, EXIT.1)), "{off}: beside: {:?}", t.out);
            assert!(near32(t.sit, sit) && t.sit_v == (0.0, 0.0) && kept, "{off}: untouched: {t:?}");
        } else {
            assert!(near(t.out, EXIT), "{off}: the exit's middle as before: {:?}", t.out);
            assert!(t.sit_v != (0.0, 0.0), "{off}: P1 shoved: {t:?}");
            assert!(!kept, "{off}: P1, a carrier landed on by an enemy, loses the flag: {t:?}");
        }
    }
    // (sitting off the middle towards the side it comes out on: the spot follows, never overlapping)
    let sit = (EXIT.0 + 0.09, EXIT.1 - 0.04);
    let mut room = room_n(&sit_map(&[]), json!({}), 2);
    let (t, kept) = trip(&mut room, sit, (3.0, 0.0), &[], 40);
    assert!(near32(t.out, (sit.0 + 0.475 + 0.475 + SIT_GAP, EXIT.1)) && near32(t.sit, sit) && t.sit_v == (0.0, 0.0) && kept, "off the middle: {t:?}");
}

/// a blocked side: the next in order. Wall right: heading right and a little up, above; a little down, below. A spike
/// right and above: below. Wall right, above and below: left, the way back. Another ball on the right: above
#[test]
fn blocked_side_takes_the_next() {
    let cases: Vec<(&str, Vec<(usize, usize, char)>, (f64, f64), (f64, f64))> = vec![
        ("wall right, up", vec![(15, 7, '#')], (3.0, -0.5), (EXIT.0, EXIT.1 - 1.0)),
        ("wall right, down", vec![(15, 7, '#')], (3.0, 0.5), (EXIT.0, EXIT.1 + 1.0)),
        ("spikes right and above", vec![(15, 7, '*'), (14, 6, '*')], (3.0, -0.5), (EXIT.0, EXIT.1 + 1.0)),
        ("walls right, above, below", vec![(15, 7, '#'), (14, 6, '#'), (14, 8, '#')], (3.0, -0.5), (EXIT.0 - 1.0, EXIT.1)),
        ("a gate right", vec![(15, 7, 'g')], (3.0, 0.0), (EXIT.0, EXIT.1 - 1.0)),
    ];
    for (what, extra, v, want) in cases {
        let mut room = room_n(&sit_map(&extra), json!({}), 2);
        let (t, kept) = trip(&mut room, EXIT, v, &[], 40);
        let d = 0.475 + 0.475 + SIT_GAP;
        assert!(near(t.out, (EXIT.0 + (want.0 - EXIT.0) * d, EXIT.1 + (want.1 - EXIT.1) * d)), "{what}: P0 out at {:?}, want {want:?}", t.out);
        assert!(near(t.sit, EXIT) && t.sit_v == (0.0, 0.0), "{what}: P1 untouched: {t:?}");
        if want.0 >= EXIT.0 {
            assert!(kept, "{what}: P1 keeps the flag: {t:?}");
        }
    }
    // (another ball one tile right of the exit: above)
    let mut room = room_n(&sit_map(&[]), json!({}), 3);
    let (t, _) = trip(&mut room, EXIT, (3.0, 0.0), &[(EXIT.0 + 1.0, EXIT.1)], 0);
    assert!(near(t.out, (EXIT.0, EXIT.1 - 0.475 - 0.475 - SIT_GAP)), "a ball right: above: {:?}", t.out);
}

/// every side blocked: the shove as before (P0 on the exit's middle, P1 pushed)
#[test]
fn all_blocked_shoves() {
    let walls = vec![(15, 7, '#'), (13, 7, '#'), (14, 6, '#'), (14, 8, '#')];
    let mut room = room_n(&sit_map(&walls), json!({}), 2);
    let (t, kept) = trip(&mut room, EXIT, (3.0, 0.0), &[], 40);
    assert!(near(t.out, EXIT), "all blocked: the exit's middle: {:?}", t.out);
    assert!(t.sit_v != (0.0, 0.0) && !kept, "all blocked: P1 shoved and tagged as before: {t:?}");
}

/// the TagBalls set has no exit shove and no portal-sit: P0 lands on the exit's middle as before
#[test]
fn tagballs_set_as_before() {
    let mut room = room_n(&sit_map(&[]), json!({ "physics": 1 }), 2);
    assert_eq!(room.phys.portal_shove_radius, 0.0);
    let (t, _) = trip(&mut room, EXIT, (3.0, 0.0), &[], 0);
    assert!(near(t.out, EXIT), "TagBalls: the exit's middle: {:?}", t.out);
}

/// portal-sit-2: on the other perpendicular and the way back the ball comes out moving at the sitter;
/// its speed toward the sitter is dropped (the rest kept), so with no key the sitter is never touched in 60 ticks, an
/// enemy flag carrier keeps the flag and a teammate is not pushed. The verifier's cases; control (13s: all its speed
/// kept): the carrier is popped or the teammate pushed in each
#[test]
fn back_sides_leave_the_sitter_untouched() {
    let walls3 = vec![(15, 7, '#'), (14, 6, '#'), (14, 8, '#')];
    let walls2 = vec![(15, 7, '#'), (14, 6, '#')];
    let corridor = vec![(13, 7, '#'), (15, 7, '#'), (14, 8, '#'), (13, 6, '#'), (15, 6, '#')];
    let d = 0.475 + 0.475 + SIT_GAP;
    // (walls, way in, the side it comes out on, its speed kept along the side's cross axis)
    let mut cases: Vec<(String, Vec<(usize, usize, char)>, (f64, f64), (f64, f64))> = vec![];
    for sp in [1.0, 3.0, 6.0, 10.0] {
        cases.push((format!("way back, in at ({sp}, 0)"), walls3.clone(), (sp, 0.0), (-1.0, 0.0)));
    }
    for v in [(0.6, -0.55), (1.0, -0.9), (3.0, -2.9)] {
        cases.push((format!("other perpendicular, in at {v:?}"), walls2.clone(), v, (0.0, 1.0)));
    }
    cases.push(("dead end, in at (0, 6)".into(), corridor, (0.0, 6.0), (0.0, -1.0)));
    for (what, extra, v, side) in &cases {
        for off in [false, true] {
            STILL_OFF_TRY.with(|c| c.set(off));
            let mut room = room_n(&sit_map(extra), json!({}), 2);
            let (t, kept) = trip(&mut room, EXIT, *v, &[], 60);
            STILL_OFF_TRY.with(|c| c.set(false));
            assert!(near(t.out, (EXIT.0 + side.0 * d, EXIT.1 + side.1 * d)), "{what}: P0 out at {:?}", t.out);
            if off {
                assert!(!kept, "{what}: control (13s): the carrier is popped: {t:?}");
                continue;
            }
            // (no speed toward the sitter; across the side's axis the trip's speed kept)
            let along = t.out_v.0 * side.0 + t.out_v.1 * side.1;
            assert!(along >= 0.0, "{what}: no speed toward the sitter: {:?}", t.out_v);
            let (cx, cy) = (v.0 * side.1.abs(), v.1 * side.0.abs());
            assert!((t.out_v.0 * side.1.abs() - cx).abs() < 0.05 && (t.out_v.1 * side.0.abs() - cy).abs() < 0.05, "{what}: the cross speed kept: {:?} from {v:?}", t.out_v);
            assert!(near(t.sit, EXIT) && t.sit_v == (0.0, 0.0), "{what}: P1 untouched: {t:?}");
            assert!(kept, "{what}: P1 keeps the flag for 60 ticks: {t:?}");
        }
    }
    // (a teammate carrier on the exit, the way back: not pushed; control: pushed)
    for off in [false, true] {
        STILL_OFF_TRY.with(|c| c.set(off));
        let mut room = room_n(&sit_map(&walls3), json!({}), 3);
        let exit = feat_at(&room, FeatKind::Portal, 14, 7);
        room.players[2].portal_lock = exit as i32;
        put(&mut room, 2, EXIT.0, EXIT.1, 0.0, 0.0);
        put(&mut room, 1, 20.5, 12.5, 0.0, 0.0);
        room.players[0].pw.portal_ready = 0;
        room.players[0].portal_lock = -1;
        put(&mut room, 0, 4.5, 7.5, 6.0, 0.0);
        for _ in 0..61 {
            for p in room.players.iter_mut() {
                p.keys = 0;
            }
            room.step();
        }
        STILL_OFF_TRY.with(|c| c.set(false));
        let b = room.sim.body(room.players[2].h);
        let moved = ((b.px - EXIT.0).powi(2) + (b.py - EXIT.1).powi(2)).sqrt();
        if off {
            assert!(moved > 0.1, "teammate, control (13s): pushed {moved}");
        } else {
            assert!(moved < 1e-9, "teammate: not pushed, moved {moved}");
        }
    }
}

/// tp-holdup's one-way exit (11, 9) sits in a 1-wide notch under the red flag: below is the only clear side, so a ball
/// that went in moving up comes out under the sitter moving up into it. portal-sit-2: no speed up, the sideways speed
/// kept, the sitter untouched for 60 ticks; control (13s): the sitter is touched and moved
#[test]
fn holdup_below_leaves_the_sitter_untouched() {
    let dir = env!("CARGO_MANIFEST_DIR");
    let imp: Value = serde_json::from_str(&std::fs::read_to_string(format!("{dir}/../src/shared/maps/imported.json")).expect("imported.json")).unwrap();
    let m = imp.as_array().unwrap().iter().find(|m| m["id"] == "tp-holdup").expect("tp-holdup").clone();
    let sit = (11.5, 9.5);
    for (v, off) in [((0.4, -5.0), false), ((0.4, -5.0), true), ((-0.3, -9.0), false), ((-0.3, -9.0), true)] {
        STILL_OFF_TRY.with(|c| c.set(off));
        let mut room = room_n(&m, json!({}), 2);
        let exit = room.feats.iter().position(|f| f.kind == FeatKind::Portal && f.x == 24 && f.y == 34).expect("the entrance");
        room.players[1].shield_until = 0;
        room.players[1].portal_lock = exit as i32;
        put(&mut room, 1, sit.0, sit.1, 0.0, 0.0);
        room.players[0].pw.portal_ready = 0;
        room.players[0].portal_lock = -1;
        put(&mut room, 0, 24.5, 34.5, v.0, v.1);
        let mut out = None;
        let mut touched = false;
        for _ in 0..61 {
            for p in room.players.iter_mut() {
                p.keys = 0;
            }
            room.step();
            let (b0, b1) = (room.sim.body(room.players[0].h).clone(), room.sim.body(room.players[1].h).clone());
            if out.is_none() {
                out = Some((b0.px, b0.py, b0.vx, b0.vy));
            }
            touched |= ((b0.px - b1.px).powi(2) + (b0.py - b1.py).powi(2)).sqrt() <= 0.95 + 1e-3;
        }
        STILL_OFF_TRY.with(|c| c.set(false));
        let o = out.unwrap();
        assert!(near(( o.0, o.1), (sit.0, sit.1 + 0.475 + 0.475 + SIT_GAP)), "{v:?}: below the sitter: {o:?}");
        let b1 = room.sim.body(room.players[1].h);
        let moved = ((b1.px - sit.0).powi(2) + (b1.py - sit.1).powi(2)).sqrt();
        if off {
            assert!(touched && moved > 1e-6, "{v:?} control (13s): touched and moved: {touched} {moved}");
        } else {
            assert!(o.3 >= 0.0 && (o.2 - v.0).abs() < 0.05, "{v:?}: no speed up, the sideways kept: {o:?}");
            assert!(!touched && moved < 1e-9, "{v:?}: the sitter untouched: {touched} {moved}");
        }
    }
}

/// RoomInfo says `sit: 2` (the page's guess of its own covered trip, client/game/portalSit.ts) only where the room
/// places a covered trip at all (sit_map_ok); `ps` as before. Control: the lab plain says it; Jump on (the map's key or
/// a private game's rule), a rally ball tile 'Q' and a gravity piece ':' do not
#[test]
fn room_info_says_sit_only_where_placed() {
    for (what, extra, rules, key, sit) in [
        ("plain", vec![], json!({}), None, true),
        ("Jump (rule)", vec![], json!({ "jump": 1 }), None, false),
        ("Jump (map key)", vec![], json!({}), Some("jump"), false),
        ("rally ball tile", vec![(8, 12, 'Q')], json!({}), None, false),
    ] {
        let mut m = sit_map(&extra);
        if let Some(k) = key {
            m[k] = json!(true);
        }
        let room = room_n(&m, rules, 2);
        let v = crate::session::room_info("r", &room, "local", None);
        assert_eq!(v["ps"], json!(1), "{what}: ps as before");
        assert_eq!(v.get("sit").is_some(), sit, "{what}: sit {:?}", v.get("sit"));
        if sit {
            assert_eq!(v["sit"], json!(2));
        }
    }
}

/// The kept answers of scripts/portal-sit-parity-test.ts (never run by default: `cargo test -p tb-room --lib
/// sit_parity_scan -- --ignored --nocapture --test-threads=1 > scan.out`, then `BLESS=scan.out npx tsx
/// scripts/portal-sit-parity-test.ts`): every map with a portal (imported.json and server-rs/maps), every exit
/// (not a one-way exit's own spot), 16 sitters within 0.1 tiles of its middle and ways in (4 speeds, 8 headings and 8
/// random), the room's portal_sit answer and what RoomInfo says
#[test]
#[ignore]
fn sit_parity_scan() {
    let dir = env!("CARGO_MANIFEST_DIR");
    let mut maps: Vec<(String, Value)> = vec![];
    let imp: Value = serde_json::from_str(&std::fs::read_to_string(format!("{dir}/../src/shared/maps/imported.json")).unwrap()).unwrap();
    for m in imp.as_array().unwrap() {
        maps.push((format!("imp:{}", m["id"].as_str().unwrap()), m.clone()));
    }
    let mut names: Vec<_> = std::fs::read_dir(format!("{dir}/maps")).unwrap().filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.extension().map_or(false, |x| x == "json")).collect();
    names.sort();
    for p in names {
        let Ok(t) = std::fs::read_to_string(&p) else { continue };
        let Ok(m) = serde_json::from_str::<Value>(&t) else { continue };
        if m.get("tiles").is_some() {
            maps.push((format!("file:{}", p.file_name().unwrap().to_string_lossy()), m));
        }
    }
    let lcg = |s: &mut u64| {
        *s = s.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        ((*s >> 11) as f64) / ((1u64 << 53) as f64)
    };
    let put = |room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64| {
        let h = room.players[i].h;
        room.sim.set_transform(h, x, y, 0.0);
        room.sim.set_velocity(h, vx, vy);
        room.players[i].keys = 0;
        room.players[i].ppx = x - vx / 60.0;
        room.players[i].ppy = y - vy / 60.0;
    };
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(|_| {}));
    let mut seed = 0x14c1u64;
    for (name, m) in &maps {
        let some = |k: &str| m.get(k).map_or(false, |p| p.as_array().map_or(false, |a| !a.is_empty()));
        if !(some("portals") || some("oneWay") || m["tiles"].as_array().map_or(false, |r| r.iter().any(|row| row.as_str().map_or(false, |s| s.contains('p'))))) {
            continue;
        }
        let m2 = m.clone();
        let Some(mut room) = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || room_n(&m2, json!({}), 2))).ok().filter(|r| r.players.iter().all(|p| p.h >= 0)) else {
            println!("SITSKIP\t{name}\tdoes not open");
            continue;
        };
        let sit = crate::session::room_info("r", &room, "local", None).get("sit").and_then(|v| v.as_u64()).unwrap_or(0);
        // (why the room places no covered trip here: sit_map_ok's parts)
        let why: Vec<&str> = [("layers", room.layers.is_some()), ("ct", room.ct.is_some()), ("pit", room.pit.is_some()), ("pieces", room.pieces.is_some()), ("grav", room.grav.is_some()), ("ground", room.sim.ground.is_some()), ("mars", !room.mars.is_empty()), ("egg", room.eggs.egg.is_some()), ("cannons", !room.cannons.is_empty()), ("objs", room.fo.objs)].into_iter().filter(|x| x.1).map(|x| x.0).collect();
        let (r0, rs) = (room.radius_of(0), room.radius_of(1));
        println!("SITPHYS\t{name}\t{:?}\t{:?}\t{:?}\t{r0:?}\t{rs:?}\t{sit}\t{:?}\t{}", room.phys.portal_shove_radius, room.phys.portal_radius, room.phys.bomb_trigger, room.phys.gate_inset, why.join(","));
        let exits: Vec<(usize, (f64, f64), Option<usize>, u8)> = room
            .feats
            .iter()
            .enumerate()
            .filter(|(_, f)| f.kind == FeatKind::Portal)
            .flat_map(|(fi, f)| {
                if !f.exits.is_empty() {
                    f.exits.iter().map(|e| (fi, (e.to.0 + 0.5, e.to.1 + 0.5), e.pair, e.to_layer)).collect::<Vec<_>>()
                } else if let Some(to) = f.to {
                    vec![(fi, (to.0 + 0.5, to.1 + 0.5), f.pair, f.to_layer)]
                } else {
                    vec![]
                }
            })
            .collect();
        for &(fi, (tx, ty), pair, l) in &exits {
            if room.fo.to_at(fi).is_some() {
                continue;
            }
            let (ex, ey) = (room.feats[fi].cx, room.feats[fi].cy);
            for k in 0..16 {
                let rho = match k % 4 {
                    0 => 0.0,
                    1 => 0.0999,
                    _ => 0.1 * lcg(&mut seed).sqrt(),
                };
                let th = lcg(&mut seed) * std::f64::consts::TAU;
                let sp = [0.5, 3.0, 8.0, 14.0][k % 4];
                let a2 = if k < 8 { k as f64 * std::f64::consts::FRAC_PI_4 } else { lcg(&mut seed) * std::f64::consts::TAU };
                put(&mut room, 1, tx + rho * th.cos(), ty + rho * th.sin(), 0.0, 0.0);
                put(&mut room, 0, ex, ey, sp * a2.cos(), sp * a2.sin());
                let (b0, b1) = (room.sim.body(room.players[0].h).clone(), room.sim.body(room.players[1].h).clone());
                let cov = room.exit_sitter(0, tx, ty, l).is_some();
                let ans = room.portal_sit(0, ex, ey, ex, ey, tx, ty, l, pair);
                let a = ans.map_or("none".to_string(), |(x, y, ux, uy, _, _)| format!("{x:?},{y:?},{ux:?},{uy:?}"));
                println!("SITQ\t{name}\t{fi}\t{tx:?}\t{ty:?}\t{ex:?}\t{ey:?}\t{:?}\t{:?}\t{:?}\t{:?}\t{:?}\t{:?}\t{}\t{a}", b0.px, b0.py, b0.vx, b0.vy, b1.px, b1.py, cov as u8);
            }
        }
    }
    std::panic::set_hook(prev);
}
