use super::{base, rotations, Event, FeatKind, Room, PHASE_PLAYING};
use serde_json::{json, Value};

const W: usize = 24;
const IN: (f64, f64) = (4.5, 7.5);
const IN2: (f64, f64) = (4.5, 11.5);
const EXITS: [(usize, usize); 5] = [(14, 3), (14, 7), (14, 11), (18, 3), (18, 7)];
const EXITS2: [(usize, usize); 2] = [(20, 11), (20, 13)];

/// the box: `n` exits on the entrance, routed `mode` ("" none), its rest 0 unless `rest`
fn route_map(n: usize, mode: &str, rest: bool) -> Value {
    let mut rows: Vec<Vec<char>> = vec!["#".repeat(W).chars().collect()];
    for _ in 1..15 {
        rows.push(format!("#{}#", ".".repeat(W - 2)).chars().collect());
    }
    rows.push("#".repeat(W).chars().collect());
    rows[2][2] = 'R';
    rows[2][21] = 'B';
    rows[12][2] = 'r';
    rows[12][21] = 'b';
    rows[7][4] = 'p';
    rows[11][4] = 'p';
    let mut ow = vec![];
    for &(x, y) in EXITS.iter().take(n) {
        rows[y][x] = 'p';
        ow.push(json!([[4, 7], [x, y]]));
    }
    for &(x, y) in EXITS2.iter() {
        rows[y][x] = 'p';
        ow.push(json!([[4, 11], [x, y]]));
    }
    let tiles: Vec<String> = rows.into_iter().map(|r| r.into_iter().collect()).collect();
    let mut m = json!({ "id": "route-lab", "name": "Route lab", "author": "test", "mode": "ctf", "tiles": tiles, "oneWay": ow, "oneWayWeight": { "4,11>20,11": 3, "4,11>20,13": 1 } });
    if !rest {
        m["portalRest"] = json!({ "4,7": 0, "4,11": 0 });
    }
    if !mode.is_empty() {
        m["portalRoute"] = json!({ "4,7": mode });
    }
    m
}
/// a private game on `m`, playing, `n` balls (red, blue, red, ...), the room's seed `seed`
fn room_n(m: &Value, n: usize, seed: u64) -> Room {
    let mut b: Value = base::game(&json!({ "map": m, "isPrivate": true, "settings": { "bots": false }, "seed": seed }));
    b["players"] = Value::Array((0..n).map(|k| json!({ "name": format!("P{k}"), "team": if k % 2 == 0 { 1 } else { 2 } })).collect());
    let teams: Vec<u8> = (0..n).map(|k| if k % 2 == 0 { 1 } else { 2 }).collect();
    let mut room = Room::from_map(m, &b, &teams).expect("map engine");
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
    assert_eq!(room.phase, PHASE_PLAYING);
    room
}
fn exit_fi(room: &Room, k: usize) -> usize {
    let (x, y) = EXITS[k];
    room.feats.iter().position(|f| f.kind == FeatKind::Portal && f.x == x as i32 && f.y == y as i32).unwrap()
}
fn put(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
    let h = room.players[i].h;
    room.sim.set_transform(h, x, y, 0.0);
    room.sim.set_velocity(h, vx, vy);
    room.players[i].keys = 0;
    room.players[i].pw.portal_ready = 0;
    room.players[i].portal_lock = -1;
}
/// the balls `who` put at `at` (their own spot each), one step: each one's portal event's x (None: no trip)
fn step_trips(room: &mut Room, who: &[(usize, (f64, f64))]) -> Vec<Option<i8>> {
    for (k, &(i, at)) in who.iter().enumerate() {
        put(room, i, at.0, at.1, 0.0, 0.0);
        // (the others parked apart, out of the way)
        let _ = k;
    }
    room.events.clear();
    room.step();
    who.iter()
        .map(|&(i, _)| {
            let id = room.players[i].id;
            room.events.iter().find_map(|e| match e { Event::Portal { id: d, x, .. } if *d == id => Some(*x), _ => None })
        })
        .collect()
}
fn trip(room: &mut Room, i: usize) -> Option<i8> {
    step_trips(room, &[(i, IN)])[0]
}
/// where ball i is
fn at(room: &Room, i: usize) -> (f64, f64) {
    let b = room.sim.body(room.players[i].h);
    (b.px, b.py)
}
fn park(room: &mut Room, i: usize) {
    put(room, i, 10.5 + i as f64, 13.5, 0.0, 0.0);
}

#[test]
fn route_team_exits() {
    // (invariant 3: 3 exits, team 2 at exit 1 every trip, team 4 at exit 0, team 0 at exit 0; team 1 at 0, team 3 at 2)
    let mut room = room_n(&route_map(3, "team", false), 2, 7);
    park(&mut room, 1);
    for (team, want) in [(2u8, 1i8), (2, 1), (2, 1), (4, 0), (0, 0), (1, 0), (3, 2)] {
        room.players[0].team = team;
        let x = trip(&mut room, 0);
        assert_eq!(x, Some(want), "team {team}");
        let (ex, ey) = EXITS[want as usize];
        let p = at(&room, 0);
        assert!((p.0 - (ex as f64 + 0.5)).abs() < 1e-5 && (p.1 - (ey as f64 + 0.5)).abs() < 1e-5, "team {team} lands on exit {want}: {p:?}");
    }
    // (2 exits, fewer than the teams: 3 wraps to 0, 4 to 1; 5 exits, more than the teams: 4 at 3, exit 4 never)
    let mut room = room_n(&route_map(2, "team", false), 2, 7);
    park(&mut room, 1);
    for (team, want) in [(1u8, 0i8), (2, 1), (3, 0), (4, 1)] {
        room.players[0].team = team;
        assert_eq!(trip(&mut room, 0), Some(want), "2 exits, team {team}");
    }
    let mut room = room_n(&route_map(5, "team", false), 2, 7);
    park(&mut room, 1);
    for (team, want) in [(1u8, 0i8), (2, 1), (3, 2), (4, 3)] {
        room.players[0].team = team;
        assert_eq!(trip(&mut room, 0), Some(want), "5 exits, team {team}");
    }
}

#[test]
fn route_team_resting_exit_goes() {
    let mut room = room_n(&route_map(2, "team", false), 2, 7);
    park(&mut room, 1);
    let red = room.feats.iter().position(|f| f.kind == FeatKind::Flag && f.x == 21 && f.y == 2).unwrap();
    for _ in 0..30 {
        put(&mut room, 0, 21.5, 2.5, 0.0, 0.0);
        room.step();
        if room.players[0].carrying == red as i32 {
            break;
        }
    }
    assert_eq!(room.players[0].carrying, red as i32, "P0 holds the blue side's flag");
    room.players[0].team = 3;
    let e0 = exit_fi(&room, 0);
    let t = room.tick;
    room.set_feat(e0, 0, t + 5);
    assert_eq!(trip(&mut room, 0), Some(0), "exit 0 resting: the trip goes there all the same");
    let (ex, ey) = EXITS[0];
    assert!((at(&room, 0).0 - (ex as f64 + 0.5)).abs() < 0.5 && (at(&room, 0).1 - (ey as f64 + 0.5)).abs() < 0.5, "on exit 0");
    assert_eq!(room.players[0].carrying, red as i32, "the flag kept");
}

#[test]
fn route_turn_order() {
    // (invariant 5, per ball: 3 exits, one ball: 0, 1, 2, 0; a resting exit taken, never skipped)
    let mut room = room_n(&route_map(3, "turn", false), 2, 7);
    park(&mut room, 1);
    let got: Vec<Option<i8>> = (0..4).map(|_| trip(&mut room, 0)).collect();
    assert_eq!(got, vec![Some(0), Some(1), Some(2), Some(0)]);
    let fi = entrance(&room);
    assert_eq!(room.turn_of(0, fi), 1);
    assert_eq!(room.turn_of(1, fi), 0, "the other ball's count untouched");
    let e1 = exit_fi(&room, 1);
    let t = room.tick;
    room.set_feat(e1, 0, t + 3);
    assert_eq!(trip(&mut room, 0), Some(1), "exit 1 resting: taken all the same");
    assert_eq!(room.turn_of(0, fi), 2);
    let t = room.tick;
    for k in 0..3 {
        let e = exit_fi(&room, k);
        room.set_feat(e, 0, t + 3);
    }
    assert_eq!(trip(&mut room, 0), Some(2), "every exit resting: still a trip, to the next in order");
    assert_eq!(room.turn_of(0, fi), 3);
    // (a new game: every count back to 0)
    room.reset_game();
    assert_eq!(room.turn_of(0, fi), 0);
}

#[test]
fn route_turn_per_ball() {
    let mut room = room_n(&route_map(3, "turn", false), 4, 7);
    park(&mut room, 2);
    park(&mut room, 1);
    park(&mut room, 3);
    assert_eq!(trip(&mut room, 0), Some(0));
    assert_eq!(trip(&mut room, 0), Some(1));
    park(&mut room, 0);
    let got = step_trips(&mut room, &[(3, (IN.0 + 0.3, IN.1)), (1, (IN.0 - 0.3, IN.1))]);
    assert_eq!(got, vec![Some(0), Some(0)], "same tick: each ball its own count");
    park(&mut room, 1);
    park(&mut room, 3);
    assert_eq!(trip(&mut room, 0), Some(2), "ball 0 goes on from its own count");
    let fi = entrance(&room);
    let ids: Vec<u8> = room.players.iter().map(|p| p.id).collect();
    assert_eq!(room.feats_json()[fi]["c"], json!([[ids[0], 3], [ids[1], 1], [ids[3], 1]]), "the init's counts: [id, count] in player order");
}

/// a run: `turns` ticks of turn-portal trips (else the ball idle as long), then 12 trips through the weighted
/// entrance: their exits and the seed after
fn weighted_after(turns: bool) -> (Vec<Option<i8>>, Vec<(f64, f64)>, u32) {
    let mut room = room_n(&route_map(3, "turn", false), 2, 11);
    park(&mut room, 1);
    for _ in 0..50 {
        if turns {
            assert!(trip(&mut room, 0).is_some());
        } else {
            park(&mut room, 0);
            room.step();
        }
    }
    let mut outs = vec![];
    let mut xs = vec![];
    for _ in 0..12 {
        xs.push(step_trips(&mut room, &[(0, IN2)])[0]);
        outs.push(at(&room, 0));
    }
    (xs, outs, room.seed)
}

#[test]
fn route_never_draws() {
    // (invariant 2: a weighted portal's picks the same with or without 50 turn-portal trips before them)
    let (xa, oa, sa) = weighted_after(false);
    let (xb, ob, sb) = weighted_after(true);
    assert!(xa.iter().all(|x| *x == Some(-1)), "the weighted portal's events carry no x: {xa:?}");
    assert_eq!(xa, xb);
    assert_eq!(oa, ob, "the same exits");
    assert_eq!(sa, sb, "the same draws");
    assert!(oa.iter().any(|p| p.0 > 19.0 && p.1 < 12.0) && oa.iter().any(|p| p.1 > 13.0), "both weighted exits taken: {oa:?}");
}

#[test]
fn route_random_from_seed() {
    // (a map without the key: two rooms on one seed draw the same exits; the routed key read only with 2 to 8 exits)
    let run = |seed: u64| -> Vec<(f64, f64)> {
        let mut room = room_n(&route_map(3, "", false), 2, seed);
        park(&mut room, 1);
        (0..12).map(|_| { assert_eq!(trip(&mut room, 0), Some(-1)); at(&room, 0) }).collect()
    };
    assert_eq!(run(5), run(5));
    // (one exit: a plain trip, the key ignored, no x)
    let mut room = room_n(&route_map(1, "team", false), 2, 7);
    park(&mut room, 1);
    room.players[0].team = 2;
    assert_eq!(trip(&mut room, 0), Some(-1));
}

/// a ball heading in at (3, 1) carrying the flag, exits 1 and 2 resting (`routed`: team 1's portal, else by weight):
/// where it came out, its speed, its lock, every feature's state, its flag
fn one_trip(routed: bool) -> String {
    let mut room = room_n(&route_map(3, if routed { "team" } else { "" }, true), 2, 7);
    park(&mut room, 1);
    let red = room.feats.iter().position(|f| f.kind == FeatKind::Flag && f.x == 21 && f.y == 2).unwrap();
    for _ in 0..30 {
        put(&mut room, 0, 21.5, 2.5, 0.0, 0.0);
        room.step();
        if room.players[0].carrying == red as i32 {
            break;
        }
    }
    let t = room.tick;
    for k in [1, 2] {
        let e = exit_fi(&room, k);
        room.set_feat(e, 0, t + 50);
    }
    put(&mut room, 0, IN.0 - 0.2, IN.1 + 0.1, 3.0, 1.0);
    room.events.clear();
    room.step();
    let b = room.sim.body(room.players[0].h);
    let st: Vec<(u32, u32)> = room.feats.iter().map(|f| (f.s, f.u)).collect();
    format!("{:?} {:?} {:?} {} {} {:?}", (b.px.to_bits(), b.py.to_bits()), (b.vx.to_bits(), b.vy.to_bits()), st, room.players[0].portal_lock, room.players[0].carrying, room.players[0].pw.portal_ready)
}

#[test]
fn route_trip_same_as_random_trip() {
    // (invariant 6: a routed trip to exit 0 and a by-weight trip to exit 0, the only one up, from the same state: the
    // same landing, speed, rest, lock and flag, bit for bit)
    let (a, b) = (one_trip(true), one_trip(false));
    assert_eq!(a, b);
}

#[test]
fn route_map_check() {
    // (invariant 8 and the custom map check: team, turn and player on 2 to 8 exits; anything else keeps the map out,
    // "random" (no key is by weight) too)
    let ok = |m: &Value| rotations::playable(m);
    assert!(ok(&route_map(3, "", false)), "{:?}", crate::room::custom::map_problem(&route_map(3, "", false)));
    for mode in ["team", "turn", "player"] {
        assert!(ok(&route_map(3, mode, false)), "{mode}");
    }
    for bad in [json!("Player"), json!("random"), json!("Team"), json!(""), json!(1), json!(true), json!(null), json!([]), json!({ "team": 1 })] {
        let mut m = route_map(3, "", false);
        m["portalRoute"] = json!({ "4,7": bad.clone() });
        assert!(!ok(&m), "value {bad}");
    }
    for key in ["4, 7", "-1,7", "04,7", "4", "4,7,0", "a,b", "99999,1"] {
        let mut m = route_map(3, "", false);
        m["portalRoute"] = json!({ key: "team" });
        assert!(!ok(&m), "key {key}");
    }
    // (an empty one is left out, as every key's)
    let mut m = route_map(3, "", false);
    m["portalRoute"] = json!({});
    assert!(ok(&m));
    // (9 exits refused, 8 taken; a cell without a portal or with one exit: taken, played as without it)
    let nine = |n: usize| {
        let mut m = route_map(3, "turn", false);
        let ow: Vec<Value> = (0..n).map(|k| json!([[4, 7], [10 + k, 1]])).collect();
        m["oneWay"] = json!(ow);
        m
    };
    assert!(ok(&nine(8)));
    assert!(!ok(&nine(9)));
    // (exit numbers: whole numbers within 1e9 taken; 2^60, 1e21, 1.5 refused, and 9 distinct huge exits are not "one" exit;
    // rustCustom.ts rustPortalRouteOk refuses the same, scripts/portal-route-map-test.ts)
    let with_exit = |v: Value| {
        let mut m = route_map(3, "turn", false);
        m["oneWay"] = json!([[[4, 7], [v, 2]], [[4, 7], [14, 3]]]);
        m
    };
    for v in [json!(1_000_000_000), json!(-1_000_000_000), json!(5)] {
        assert!(ok(&with_exit(v.clone())), "exit {v}");
    }
    for v in [json!(1i64 << 60), json!(1e21), json!(1.5), json!("5")] {
        assert!(!ok(&with_exit(v.clone())), "exit {v}");
    }
    let mut m = route_map(3, "team", false);
    let ow: Vec<Value> = (0..9i64).map(|k| json!([[4, 7], [(1i64 << 60) + k * 4096, 3]])).collect();
    m["oneWay"] = json!(ow);
    assert!(!ok(&m), "9 distinct huge exits");
    let mut m = route_map(3, "", false);
    m["portalRoute"] = json!({ "9,9": "team", "4,11": "turn" });
    assert!(ok(&m));
    // (a layered map: refused)
    // (the control: the same map with a floor layer and no portalRoute plays)
    let mut m = route_map(3, "", false);
    let ground = m["tiles"].clone();
    m["layers"] = json!([{ "kind": "floor", "tiles": ground }]);
    assert!(ok(&m), "layered control: {:?}", crate::room::custom::map_problem(&m));
    m["portalRoute"] = json!({ "4,7": "team" });
    assert!(!ok(&m), "layered");
}

/// (reviewer point a) a run on the box with the routed entrance (`mode`, or none) and the weighted one: 12 rounds of a
/// routed trip (or, `idle`, the ball parked as long) then a weighted trip; the weighted exits and the seed after. Each
/// routed trip leaves the seed as it was; each weighted trip moves it exactly one draw
fn mixed_run(mode: &str, idle: bool) -> (Vec<(f64, f64)>, u32) {
    let mut room = room_n(&route_map(3, mode, false), 2, 23);
    park(&mut room, 1);
    let mut outs = vec![];
    for _ in 0..12 {
        let s0 = room.seed;
        if idle {
            park(&mut room, 0);
            room.step();
        } else {
            assert!(trip(&mut room, 0).map_or(false, |x| x >= 0), "{mode}: a routed trip");
        }
        assert_eq!(room.seed, s0, "{mode}: a routed trip draws nothing");
        let s1 = room.seed;
        assert_eq!(step_trips(&mut room, &[(0, IN2)])[0], Some(-1));
        let s2 = room.seed;
        room.seed = s1;
        let _ = room.random();
        assert_eq!(room.seed, s2, "{mode}: a weighted trip is one draw of the room's seed, routed map or not");
        outs.push(at(&room, 0));
    }
    (outs, room.seed)
}

#[test]
fn route_beside_weighted_same_seed() {
    // (a routed portal and a plain weighted one on one map: whatever the routed one does, the weighted one's exits and
    // the room's seed are those of the same game with the routed ball idle; each mode)
    // (lite: the weighted portal draws from the room's seed as today on a routed map too, so its exits are the unrouted
    // map's exactly)
    let base = mixed_run("", true);
    assert!(base.0.iter().any(|p| p.1 < 12.0) && base.0.iter().any(|p| p.1 > 12.5), "both weighted exits taken: {:?}", base.0);
    for mode in ["team", "turn"] {
        assert_eq!(mixed_run(mode, true), base, "{mode}: idle, the unrouted map's weighted exits and seed");
        let (outs, seed) = mixed_run(mode, false);
        assert_eq!(outs, base.0, "{mode}: the weighted exits whatever the routed portal does");
        assert_eq!(seed, base.1, "{mode}: the seed untouched by every routed trip");
    }
}

/// (reviewer point b) exit 0 on plain floor (no portal there: a one-way landing, as oneWay allows today), exit 1 a
/// portal resting; `routed`: team 1's portal (exit 0), else by weight (exit 0 the only one up). Landing, speed, lock,
/// features, rest, as one_trip
fn floor_trip(routed: bool) -> (String, Option<i8>) {
    let mut m = route_map(2, if routed { "team" } else { "" }, false);
    let (x, y) = EXITS[0];
    let mut row: Vec<char> = m["tiles"][y].as_str().unwrap().chars().collect();
    row[x] = '.';
    m["tiles"][y] = json!(row.into_iter().collect::<String>());
    let mut room = room_n(&m, 2, 7);
    park(&mut room, 1);
    let t = room.tick;
    let e = exit_fi(&room, 1);
    room.set_feat(e, 0, t + 50);
    put(&mut room, 0, IN.0 - 0.2, IN.1 + 0.1, 3.0, 1.0);
    room.events.clear();
    room.step();
    let id = room.players[0].id;
    let xk = room.events.iter().find_map(|e| match e { Event::Portal { id: d, x, .. } if *d == id => Some(*x), _ => None });
    let b = room.sim.body(room.players[0].h);
    let st: Vec<(u32, u32)> = room.feats.iter().map(|f| (f.s, f.u)).collect();
    (format!("{:?} {:?} {:?} {} {:?}", (b.px.to_bits(), b.py.to_bits()), (b.vx.to_bits(), b.vy.to_bits()), st, room.players[0].portal_lock, room.players[0].pw.portal_ready), xk)
}

#[test]
fn route_exit_on_floor() {
    // (a routed exit with no portal at its cell: allowed, the ball lands on the tile's middle exactly as a weighted
    // trip there does, and the map check passes it)
    let (a, xa) = floor_trip(true);
    let (b, xb) = floor_trip(false);
    assert_eq!(xa, Some(0));
    assert_eq!(xb, Some(-1));
    assert_eq!(a, b);
    assert!(a.starts_with(&format!("({}, {})", 14.5f64.to_bits(), 3.5f64.to_bits())), "landed on (14, 3)'s middle: {a}");
    let mut m = route_map(2, "team", false);
    m["tiles"][3] = json!(m["tiles"][3].as_str().unwrap().replace('p', "."));
    assert!(super::portalroute::map_ok(&m));
}

/// the same seeded game, 3 exits, `mode` ("" none): red and blue each through the entrance 24 times in turn; the exit
/// index each trip lands on
fn landings(mode: &str, seed: u64) -> Vec<(u8, usize)> {
    let mut room = room_n(&route_map(3, mode, false), 2, seed);
    let mut out = vec![];
    for _ in 0..24 {
        for i in [0usize, 1] {
            let x = step_trips(&mut room, &[(i, IN)])[0];
            assert!(x.is_some(), "every trip goes");
            let p = at(&room, i);
            let k = EXITS.iter().take(3).position(|&(ex, ey)| (p.0 - (ex as f64 + 0.5)).abs() < 1e-5 && (p.1 - (ey as f64 + 0.5)).abs() < 1e-5);
            out.push((room.players[i].team, k.expect("lands on an exit")));
            // (off the exit, so the next ball does not land beside it: portal-sit)
            park(&mut room, i);
        }
    }
    out
}

#[test]
fn route_against_unrouted_same_seed() {
    // (control for invariant 1 and 3: the same seed and map, with and without `portalRoute`: team routing changes the
    // exits, no setting gives the same exits on the same seed every time)
    let plain = landings("", 9);
    assert_eq!(plain, landings("", 9), "no setting: the same seed, the same exits");
    let team = landings("team", 9);
    assert!(team.iter().all(|&(t, k)| k == (t as usize - 1) % 3), "team: red at exit 0, blue at exit 1: {team:?}");
    assert_ne!(plain, team, "routed and unrouted differ on the same seed");
    for t in [1u8, 2] {
        let used: std::collections::BTreeSet<usize> = plain.iter().filter(|&&(tt, _)| tt == t).map(|&(_, k)| k).collect();
        assert!(used.len() >= 2, "no setting: team {t} lands at more than one exit by weight: {used:?}");
    }
    let differ = plain.iter().zip(&team).filter(|(a, b)| a != b).count();
    println!("route_against_unrouted_same_seed: {differ} of {} trips land elsewhere when routed", plain.len());
}


fn entrance(room: &Room) -> usize {
    room.feats.iter().position(|f| f.kind == FeatKind::Portal && f.x == 4 && f.y == 7).unwrap()
}

#[test]
fn route_turn_counter_public() {
    // (a ball's Turn counts are the room's ordinary state: in the init's feature states as `c`, [id, count], once not 0,
    // back to 0 and left out at a new game; a map without the key never has a `c` or a `tn`)
    let mut room = room_n(&route_map(3, "turn", false), 2, 7);
    park(&mut room, 1);
    let fi = entrance(&room);
    assert!(room.feats_json()[fi].get("c").is_none(), "no count: left out");
    assert_eq!(trip(&mut room, 0), Some(0));
    assert_eq!(trip(&mut room, 0), Some(1));
    assert_eq!(room.feats_json()[fi]["c"], json!([[room.players[0].id, 2]]));
    room.reset_game();
    assert!(room.feats_json()[fi].get("c").is_none(), "a new game: 0");
    let mut plain = room_n(&route_map(3, "", false), 2, 7);
    park(&mut plain, 1);
    for _ in 0..4 {
        assert_eq!(trip(&mut plain, 0), Some(-1));
    }
    assert!(!plain.feats_json().to_string().contains("\"c\""), "no `c` on a map without the key");
    assert!(!plain.checkpoint(1000.0).to_string().contains("\"tn\""), "nor a `tn` in its checkpoint");
}

#[test]
fn route_carry_keeps_turn() {
    let m = route_map(3, "turn", false);
    let mut room = room_n(&m, 2, 5);
    park(&mut room, 1);
    assert_eq!(trip(&mut room, 0), Some(0));
    let fi = entrance(&room);
    let mut cp: Value = serde_json::from_str(&room.checkpoint(1000.0).to_string()).unwrap();
    assert_eq!(cp["balls"][0]["tn"], json!([[fi, 1]]));
    assert!(cp["balls"][1].get("tn").is_none());
    cp["balls"][0]["key"] = json!("k0");
    let mut fresh = room_n(&m, 2, 77);
    fresh.restore(&cp, 1000.0);
    let b = fresh.carried_take(Some("k0")).expect("carried");
    fresh.carried_place(0, &b);
    assert_eq!(fresh.turn_of(0, fi), 1);
    park(&mut fresh, 1);
    assert_eq!(trip(&mut fresh, 0), Some(1), "the ball's turn goes on from where it was");
    let mut ended = cp.clone();
    ended["phase"] = json!("ended");
    let mut next = room_n(&m, 2, 77);
    next.restore(&ended, 1000.0);
    assert!(next.carried_take(Some("k0")).expect("carried").get("tn").is_none(), "an end screen: the next game from 0");
    // (a hostile `tn`: huge, wrong-typed, a count past the exits, a portal that is not Turn, twice: left out, no panic)
    let r = room_n(&m, 2, 77);
    assert_eq!(r.turns_of(&json!([[u64::MAX, 1], [fi, 99], [0, 1], "x", [fi, -1], [fi, 2], [fi, 1], null])), vec![(fi as u32, 2u8)]);
    assert!(r.turns_of(&json!("tn")).is_empty());
    assert!(r.turns_of(&Value::Array((0..100_000).map(|_| json!([fi, 1])).collect())).len() == 1);
}

#[test]
fn route_turn_rejoin_keeps_count() {
    // (a person who leaves and comes back in the same game keeps their ball's count by their seat; after a new game, 0)
    let m = route_map(3, "turn", false);
    let mut room = room_n(&m, 2, 7);
    park(&mut room, 1);
    park(&mut room, 0);
    let fi = entrance(&room);
    let id = room.join_seat("Q", None, Some(1), Some("kq".into()), false, None, None, false).unwrap();
    let mut i = room.idx(id).unwrap();
    for _ in 0..30 {
        if room.players[i].h >= 0 {
            break;
        }
        room.step();
        i = room.idx(id).unwrap();
    }
    assert_eq!(trip(&mut room, i), Some(0));
    assert_eq!(trip(&mut room, i), Some(1));
    room.remove_player(i);
    let id2 = room.join_seat("Q", None, None, Some("kq".into()), false, None, None, false).unwrap();
    let i2 = room.idx(id2).unwrap();
    assert_eq!(room.turn_of(i2, fi), 2, "back in the same game: the count kept");
    room.remove_player(i2);
    room.reset_game();
    let id3 = room.join_seat("Q", None, None, Some("kq".into()), false, None, None, false).unwrap();
    assert_eq!(room.turn_of(room.idx(id3).unwrap(), fi), 0, "a new game: 0");
}

/// a seeded run: two balls through the Team entrance or the Turn one (`mode`) and the weighted one in turn, 30 rounds:
/// every exit index and landing, and the seed after
fn replay_run(mode: &str, seed: u64) -> (Vec<(Option<i8>, (u64, u64))>, u32) {
    let mut room = room_n(&route_map(3, mode, false), 2, seed);
    let mut out = vec![];
    for r in 0..30 {
        for i in [0usize, 1] {
            let x = step_trips(&mut room, &[(i, if r % 3 == 2 { IN2 } else { IN })])[0];
            let p = at(&room, i);
            out.push((x, (p.0.to_bits(), p.1.to_bits())));
            park(&mut room, i);
        }
    }
    (out, room.seed)
}

#[test]
fn route_same_seed_replays() {
    // (round 3's blocker: the server's replay of a solo run (soloVerify: a new room on the run's seed) must take the
    // page's exits. Two rooms on one seed and the same inputs: the same exits, landings and seed, each mode)
    for mode in ["", "team", "turn"] {
        for seed in [1u64, 9, 23] {
            assert_eq!(replay_run(mode, seed), replay_run(mode, seed), "{mode} seed {seed}");
        }
    }
}

#[test]
fn route_hostile_maps() {
    // (data the map check refuses, built straight into a room as a bad base would: no panic, no hang, a routed pick
    // only on 2 to 8 exits, an index always inside the exits)
    let mut cases: Vec<Value> = vec![];
    for v in [json!("player"), json!("random"), json!(7), json!([1]), json!({ "a": 1 }), json!(null)] {
        let mut m = route_map(3, "", false);
        m["portalRoute"] = json!({ "4,7": v });
        cases.push(m);
    }
    for n in [0usize, 1, 2, 9, 300] {
        let mut m = route_map(3, "team", false);
        let ow: Vec<Value> = (0..n).map(|k| json!([[4, 7], [1 + k % 20, 1 + (k / 20) % 13]])).collect();
        m["oneWay"] = json!(ow);
        cases.push(m.clone());
        m["portalRoute"] = json!({ "4,7": "turn" });
        cases.push(m);
    }
    // (an exit naming the portal itself, one naming a missing cell, one off the map)
    let mut m = route_map(2, "turn", false);
    m["oneWay"] = json!([[[4, 7], [4, 7]], [[4, 7], [14, 3]], [[4, 7], [99, 99]], [[4, 7], [-1, 2]], [[4, 7], [14, 7]]]);
    cases.push(m);
    let mut m = route_map(3, "team", false);
    m["portalRoute"] = json!({ "4,7": "team", "99,99": "turn", "x": "team" });
    cases.push(m);
    for m in &cases {
        let mut room = room_n(m, 2, 3);
        park(&mut room, 1);
        let n = room.feats[entrance(&room)].exits.len();
        for t in [0u8, 1, 2, 3, 4] {
            room.players[0].team = t;
            if let Some(Some(k)) = trip(&mut room, 0).map(|x| (x >= 0).then_some(x as usize)) {
                assert!((2..=8).contains(&n) && k < n, "{m}: exit {k} of {n}");
            }
            park(&mut room, 0);
            room.step();
        }
    }
    // (a team index past the exits wraps; past 4 or none: exit 0)
    use super::portalroute::team_exit;
    assert_eq!((team_exit(3, 2), team_exit(4, 3), team_exit(4, 8), team_exit(0, 2), team_exit(9, 2)), (0, 0, 3, 0, 0));
}


/// every ball's (team, slot) in list order
fn slots(room: &Room) -> Vec<(u8, Option<u8>)> {
    room.players.iter().map(|p| (p.team, p.ext.slot)).collect()
}
/// a person joined on `team` with seat key `key`, its ball placed: its index
fn join_on(room: &mut Room, name: &str, team: u8, key: &str) -> usize {
    let id = room.join_seat(name, None, Some(team), Some(key.into()), false, None, None, false).unwrap();
    on_ball(room, id)
}
/// steps until ball `id` is alive with a body (a rejoin's wait, a respawn): its index
fn on_ball(room: &mut Room, id: u8) -> usize {
    for _ in 0..1800 {
        let i = room.idx(id).unwrap();
        if room.players[i].h >= 0 && room.players[i].alive {
            break;
        }
        room.step();
    }
    let i = room.idx(id).unwrap();
    assert!(room.players[i].h >= 0 && room.players[i].alive, "ball {id} on the field");
    i
}
fn park_all(room: &mut Room) {
    for i in 0..room.players.len() {
        if room.players[i].h >= 0 {
            put(room, i, 1.5 + (i % 20) as f64, 13.5 + (i / 20) as f64 * 0.0, 0.0, 0.0);
        }
    }
}
/// ball i's trip through the Player entrance, the others parked
fn ptrip(room: &mut Room, i: usize) -> Option<i8> {
    park_all(room);
    let x = trip(room, i);
    park(room, i);
    x
}

#[test]
fn route_player_exits() {
    // (the rule: slots 0, 1, 2 per team in join order, the exit slot mod n, the same every trip; red slot j and blue slot
    // j the same exit index (invariant 9's room half); 1 exit or 9: by weight, the map check refusing 9)
    let mut room = room_n(&route_map(3, "player", false), 6, 7);
    assert_eq!(slots(&room), vec![(1, Some(0)), (2, Some(0)), (1, Some(1)), (2, Some(1)), (1, Some(2)), (2, Some(2))]);
    for _ in 0..2 {
        for (i, want) in [(0usize, 0i8), (1, 0), (2, 1), (3, 1), (4, 2), (5, 2)] {
            assert_eq!(ptrip(&mut room, i), Some(want), "ball {i}");
        }
    }
    let mut room = room_n(&route_map(2, "player", false), 6, 7);
    for (i, want) in [(0usize, 0i8), (1, 0), (2, 1), (3, 1), (4, 0), (5, 0)] {
        assert_eq!(ptrip(&mut room, i), Some(want), "2 exits, ball {i}");
    }
    let mut one = room_n(&route_map(1, "player", false), 2, 7);
    park(&mut one, 1);
    assert_eq!(trip(&mut one, 0), Some(-1), "1 exit: played as an ordinary portal");
    let mut m9 = route_map(3, "player", false);
    m9["oneWay"] = json!((0..9).map(|k| json!([[4, 7], [1 + k, 1]])).collect::<Vec<_>>());
    assert!(!rotations::playable(&m9), "9 exits refused");
    // (the wire: `sl` [slot] on the Player map only; the Team map's list the same less `sl`)
    let mut team = room_n(&route_map(3, "team", false), 6, 7);
    let (pl, tl) = (room.players_text(), team.players_text());
    assert!(pl.contains("\"sl\":[2]") && !tl.contains("\"sl\""), "{pl}");
    let strip = |s: &str| regex_lite_strip(s);
    assert_eq!(strip(&pl), tl);
}
/// a players list with every `"sl":[a,b],` taken out
fn regex_lite_strip(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(k) = rest.find("\"sl\":[") {
        out.push_str(&rest[..k]);
        let e = rest[k..].find(']').unwrap();
        rest = &rest[k + e + 1..];
        if let Some(r) = rest.strip_prefix(',') {
            rest = r;
        }
    }
    out.push_str(rest);
    out
}

#[test]
fn route_player_warmup_start() {
    // (invariant 2, section 10 input 1: warmup, red slots 0, 1, 2 on three exits; the slot 1 ball leaves; the host starts:
    // the old slot 2 ball holds slot 1 and leaves by exit 1; the players list says so in the same tick as the reset)
    let mut room = room_n(&route_map(3, "player", false), 6, 7);
    room.phase = super::PHASE_WARMUP;
    room.phase_ends = 0;
    room.step();
    let id2 = room.players[4].id;
    assert_eq!(room.players[4].ext.slot, Some(2));
    room.remove_player(2);
    room.step();
    let i = room.idx(id2).unwrap();
    assert_eq!(room.players[i].ext.slot, Some(2), "another's leave moves no slot");
    let before = room.players_text();
    room.start_countdown();
    assert_eq!(room.players[i].ext.slot, Some(1), "a new game: renumbered");
    let after = room.players_text();
    assert_ne!(before, after, "the list changed with the reset");
    assert!(after.contains("\"sl\":[1]"), "{after}");
    room.phase_ends = room.tick + 1;
    for _ in 0..3000 {
        if room.phase == PHASE_PLAYING {
            break;
        }
        room.step();
    }
    let i = room.idx(id2).unwrap();
    assert_eq!(ptrip(&mut room, i), Some(1));
}

/// a scripted Player game on `seed`: joins, a leave, a rejoin, trips: every slot list and exit
fn player_script(seed: u64) -> Vec<String> {
    let mut room = room_n(&route_map(3, "player", false), 4, seed);
    let mut out = vec![format!("{:?}", slots(&room))];
    let a = join_on(&mut room, "A", 1, "ka");
    let _b = join_on(&mut room, "B", 2, "kb");
    for i in 0..room.players.len() {
        out.push(format!("{i} {:?}", ptrip(&mut room, i)));
    }
    room.remove_player(a);
    room.step();
    let _c = join_on(&mut room, "C", 1, "kc");
    out.push(format!("{:?}", slots(&room)));
    for i in 0..room.players.len() {
        out.push(format!("{i} {:?}", ptrip(&mut room, i)));
    }
    room.reset_game();
    out.push(format!("{:?}", slots(&room)));
    out
}

#[test]
fn route_player_seed_free() {
    // (invariant 4: the same joins, leaves and trips on seeds 1 to 8: the same slots and exits; a weighted portal's draws
    // the same with or without 50 Player trips before them)
    let first = player_script(1);
    for seed in 2..=8 {
        assert_eq!(player_script(seed), first, "seed {seed}");
    }
    let run = |player: bool| {
        let mut room = room_n(&route_map(3, "player", false), 2, 11);
        park(&mut room, 1);
        for _ in 0..50 {
            if player {
                assert!(trip(&mut room, 0).is_some());
            } else {
                park(&mut room, 0);
                room.step();
            }
        }
        let mut xs = vec![];
        for _ in 0..12 {
            xs.push(step_trips(&mut room, &[(0, IN2)])[0]);
            let p = at(&room, 0);
            xs.push(Some((p.0 * 100.0) as i8));
        }
        (xs, room.seed)
    };
    assert_eq!(run(true), run(false));
}

#[test]
fn route_player_even() {
    // (invariant 6: 4 teams of 1 to 8 balls after a new game: each team's slots 0 to p-1, so for 2 to 8 exits the
    // counts per exit differ by at most 1; on the room's own 2 to 5 exit maps, by its own pick)
    for n in 2..=5usize {
        for sizes in [[1usize, 8, 3, 4], [2, 5, 7, 1], [6, 6, 2, 2], [8, 1, 1, 5]] {
            let total: usize = sizes.iter().sum();
            let mut room = room_n(&route_map(n, "player", false), 2, 7);
            for k in 2..total {
                join_on(&mut room, &format!("J{k}"), 1, &format!("kj{k}"));
            }
            let mut t = 0;
            for (team, &sz) in sizes.iter().enumerate() {
                for _ in 0..sz {
                    room.players[t].team = team as u8 + 1;
                    t += 1;
                }
            }
            room.reset_game();
            let fi = entrance(&room);
            for team in 1..=4u8 {
                let mut got: Vec<u8> = room.players.iter().filter(|p| p.team == team).map(|p| p.ext.slot.unwrap()).collect();
                got.sort();
                assert_eq!(got, (0..sizes[team as usize - 1] as u8).collect::<Vec<_>>(), "team {team}");
                for m in 2..=8usize {
                    let mut c = vec![0; m];
                    for s in &got {
                        c[*s as usize % m] += 1;
                    }
                    assert!(c.iter().max().unwrap() - c.iter().min().unwrap() <= 1, "{sizes:?} team {team} {m} exits: {c:?}");
                }
                let mut c = vec![0; n];
                for i in 0..room.players.len() {
                    if room.players[i].team == team {
                        c[room.route_pick(fi, i).unwrap().unwrap()] += 1;
                    }
                }
                assert!(c.iter().max().unwrap() - c.iter().min().unwrap() <= 1, "{sizes:?} team {team} room {n} exits: {c:?}");
            }
        }
    }
}

#[test]
fn route_player_stable() {
    // (invariant 7: a ball's exit the same on every trip across 20 joins and leaves of others, a pop and respawn, and
    // its own leave and rejoin to its free slot; a team switch takes the lowest free on the new team)
    let mut room = room_n(&route_map(3, "player", false), 4, 7);
    let q = join_on(&mut room, "Q", 1, "kq");
    let qid = room.players[q].id;
    let s0 = room.players[q].ext.slot.unwrap();
    let want = Some((s0 % 3) as i8);
    let mut others: Vec<u8> = vec![];
    for k in 0..20 {
        if k % 3 == 2 && !others.is_empty() {
            let id = others.remove(k % others.len());
            let i = room.idx(id).unwrap();
            room.remove_player(i);
        } else {
            let i = join_on(&mut room, &format!("O{k}"), 1 + (k % 2) as u8, &format!("ko{k}"));
            others.push(room.players[i].id);
        }
        let q = room.idx(qid).unwrap();
        assert_eq!(ptrip(&mut room, q), want, "after change {k}");
    }
    let q = room.idx(qid).unwrap();
    room.pop(q, None, "test", None);
    room.step();
    let q = on_ball(&mut room, qid);
    assert_eq!(ptrip(&mut room, q), want, "after a pop and respawn");
    room.remove_player(q);
    room.step();
    let q = join_on(&mut room, "Q", 1, "kq");
    assert_eq!(room.players[q].ext.slot, Some(s0), "back in the same game: its slot");
    assert_eq!(ptrip(&mut room, q), want, "after its own leave and rejoin");
    // (a switch: the lowest free on the new team)
    let qid = room.players[q].id;
    let blue: Vec<u8> = room.players.iter().filter(|p| p.team == 2).filter_map(|p| p.ext.slot).collect();
    room.players[q].team = 2;
    room.step();
    let q = room.idx(qid).unwrap();
    let low = (0u8..).find(|s| !blue.contains(s)).unwrap();
    assert_eq!(room.players[q].ext.slot, Some(low), "blue before {blue:?}, now {:?}", slots(&room));
}

#[test]
fn route_player_takeover() {
    // (invariant 8, section 10 input 2: a person takes a popped bot's ball holding slot 2: no spare event is sent, and
    // the person's next players list has slot 2; their first trip leaves by exit 2)
    let mut room = room_n(&route_map(3, "player", false), 4, 7);
    // (a watcher: team 0, no ball, so no slot (departure c); it joins first, as a join's seat balance drops extra bots)
    let pid = room.join_seat("P", None, Some(0), Some("kp".into()), false, None, None, false).unwrap();
    room.step();
    let p = room.idx(pid).unwrap();
    assert_eq!((room.players[p].team, room.players[p].ext.slot), (0, None), "a watcher holds no slot");
    let bot = room.add_bot(1, "Bot").unwrap();
    for _ in 0..30 {
        room.step();
    }
    let b = room.idx(bot).unwrap();
    assert_eq!(room.players[b].ext.slot, Some(2));
    let list = room.players_text();
    let me = &list[list.find(&format!("\"id\":{pid},")).unwrap()..];
    assert!(!me[..me.find('}').unwrap()].contains("\"sl\""), "a watcher's entry has no sl: {list}");
    // (the join's seat on red, as room.rs's join-in-place seats the person before the take: the lowest free, 3)
    let p = room.idx(pid).unwrap();
    room.players[p].team = 1;
    room.step();
    let p = room.idx(pid).unwrap();
    assert_eq!(room.players[p].ext.slot, Some(3));
    let b = room.idx(bot).expect("the bot still in");
    room.pop(b, None, "test", None);
    room.events.clear();
    room.take_bot_ball(pid, bot);
    assert!(room.idx(bot).is_none(), "the bot gone with the take");
    assert!(!room.events.iter().any(|e| matches!(e, Event::Spare { .. })), "a popped ball: no spare event");
    let list = room.players_text();
    assert!(list.contains("\"sl\":[2]"), "{list}");
    let p = room.idx(pid).unwrap();
    assert_eq!((room.players[p].team, room.players[p].ext.slot), (1, Some(2)));
    room.step();
    let p = on_ball(&mut room, pid);
    assert_eq!(room.players[p].ext.slot, Some(2), "after its respawn");
    assert_eq!(ptrip(&mut room, p), Some(2));
    // (a ball moved to team 0 with no map spot: its slot dropped from the list)
    room.players[p].team = 0;
    room.step();
    let p = room.idx(pid).unwrap();
    assert_eq!(room.players[p].ext.slot, None);
}

#[test]
fn route_player_carry() {
    // (invariant 12, section 10 input 3: a checkpoint with red slots 0, 0, 200 restores as 0, 1, 2 in list order; a
    // join before the first trip takes 3; slots ride the checkpoint's `rs`; an end screen drops them)
    let m = route_map(3, "player", false);
    let room = room_n(&m, 6, 5);
    let mut cp: Value = serde_json::from_str(&room.checkpoint(1000.0).to_string()).unwrap();
    assert_eq!((cp["balls"][0]["rs"].clone(), cp["balls"][4]["rs"].clone()), (json!(0), json!(2)));
    for (k, s) in [(0usize, 0), (2, 0), (4, 200)] {
        cp["balls"][k]["rs"] = json!(s);
        cp["balls"][k]["key"] = json!(format!("k{k}"));
    }
    let mut fresh = room_n(&m, 6, 77);
    fresh.restore(&cp, 1000.0);
    for k in [0usize, 2, 4] {
        let b = fresh.carried_take(Some(&format!("k{k}"))).expect("carried");
        fresh.carried_place(k, &b);
    }
    fresh.step();
    assert_eq!([0usize, 2, 4].map(|k| fresh.players[k].ext.slot), [Some(0), Some(1), Some(2)]);
    let j = join_on(&mut fresh, "J", 1, "kj");
    assert_eq!(fresh.players[j].ext.slot, Some(3));
    assert_eq!(ptrip(&mut fresh, 4), Some(2));
    // (the bound, SLOT_CAP 64: a checkpoint's 63 kept, 64 replaced by the lowest free)
    let mut edge = cp.clone();
    for (k, s) in [(0usize, 63), (2, 64), (4, 1)] {
        edge["balls"][k]["rs"] = json!(s);
        edge["balls"][k]["key"] = json!(format!("k{k}"));
    }
    let mut e2 = room_n(&m, 6, 77);
    e2.restore(&edge, 1000.0);
    for k in [0usize, 2, 4] {
        let b = e2.carried_take(Some(&format!("k{k}"))).expect("carried");
        e2.carried_place(k, &b);
    }
    let dbg = format!("phase {} wants {:?}", e2.phase, [0usize, 2, 4].map(|k| e2.players[k].ext.slot_want));
    e2.step();
    assert_eq!([0usize, 2, 4].map(|k| e2.players[k].ext.slot), [Some(63), Some(0), Some(1)], "63 kept, 64 replaced; {dbg}");
    let mut ended = cp.clone();
    ended["phase"] = json!("ended");
    let mut next = room_n(&m, 6, 77);
    next.restore(&ended, 1000.0);
    assert!(next.carried_take(Some("k0")).expect("carried").get("rs").is_none(), "an end screen: renumbered at the next game");
}

#[test]
fn route_player_same_seed_replays() {
    // (invariant 3's room half: two rooms on one seed and the same inputs take the same exits and landings)
    for seed in [1u64, 9, 23] {
        assert_eq!(replay_run("player", seed), replay_run("player", seed), "seed {seed}");
    }
}

/// a person P on red takes bot B's ball after B made one Turn trip (count 1, P's 0): B's ball popped (`popped`) or live
/// (a `spare` event); P's count after the take, and whether a `spare` event was sent
fn turn_take(popped: bool) -> (u8, bool) {
    let mut room = room_n(&route_map(3, "turn", false), 4, 7);
    park_all(&mut room);
    let fi = entrance(&room);
    let pid = room.join_seat("P", None, Some(0), Some("kp".into()), false, None, None, false).unwrap();
    room.step();
    let bot = room.add_bot(1, "Bot").unwrap();
    let b = on_ball(&mut room, bot);
    assert_eq!(ptrip(&mut room, b), Some(0));
    let b = room.idx(bot).unwrap();
    assert_eq!(room.turn_of(b, fi), 1);
    let p = room.idx(pid).unwrap();
    room.players[p].team = 1;
    room.step();
    let b = room.idx(bot).unwrap();
    if popped {
        room.pop(b, None, "test", None);
    }
    room.events.clear();
    room.take_bot_ball(pid, bot);
    let spare = room.events.iter().any(|e| matches!(e, Event::Spare { .. }));
    (room.turn_of(room.idx(pid).unwrap(), fi), spare)
}

#[test]
fn route_turn_takeover_counts() {
    assert_eq!(turn_take(true), (0, false), "a popped ball taken: no spare event, the taker's own count");
    assert_eq!(turn_take(false), (1, true), "a live ball taken: a spare event, the ball's count");
}

fn tag_map(route: &str, mode: &str) -> Value {
    let mut m = route_map(3, route, false);
    match mode {
        "freeze" => {
            m["mode"] = json!("mini");
            m["mini"] = json!("freeze");
        }
        "ctf" => {}
        _ => m["mode"] = json!(mode),
    }
    m
}
/// ball `i`'s exit, then another ball's tag moves it to `to` (`tag`) with the ball alive, its exit again, then it is
/// popped and respawns, its exit a third time: (before, after the tag, after the respawn, alive across the tag, its
/// team after the respawn)
fn tag_run(route: &str, mode: &str, i: usize, tag: bool) -> (Option<i8>, Option<i8>, Option<i8>, bool, u8, u8) {
    let mut room = room_n(&tag_map(route, mode), 6, 7);
    let id = room.players[i].id;
    // (the other of the two teams; a mode may have moved the ball since the room was made)
    let to = if room.players[i].team == 1 { 2 } else { 1 };
    let a = ptrip(&mut room, i);
    if tag {
        room.mode_team(i, to);
    }
    room.step();
    let i = room.idx(id).unwrap();
    let alive = room.players[i].alive && room.players[i].h >= 0;
    let b = ptrip(&mut room, i);
    room.pop(i, None, "test", None);
    let i = on_ball(&mut room, id);
    let team = room.players[i].team;
    let c = ptrip(&mut room, i);
    (a, b, c, alive, team, to)
}
fn tag_team(mode: &str) {
    // (a ball tagged to the other team keeps its exit while it lives; at its respawn: its team's exit)
    let (a, b, c, alive, team, _) = tag_run("team", mode, 1, true);
    assert!(alive, "{mode}: the tagged ball stays alive");
    assert_eq!(b, a, "{mode}: Team: a tag moved a live ball's exit");
    assert_eq!(c, Some(((team as i8) - 1) % 3), "{mode}: at its respawn the new team's exit (team {team})");
    let (a0, b0, c0, _, team0, _) = tag_run("team", mode, 1, false);
    assert_eq!((a0, b0), (a, a), "{mode} control: no tag");
    assert_eq!(c0, Some(((team0 as i8) - 1) % 3), "{mode} control: no tag");
}
fn tag_player(mode: &str) {
    // (ball 3: tagged to the other team it keeps its slot and exit while it lives; at its respawn the lowest free slot of
    // its team)
    let (a, b, c, alive, team, to) = tag_run("player", mode, 3, true);
    assert!(alive, "{mode}: the tagged ball stays alive");
    assert_eq!(b, a, "{mode}: Player: a tag moved a live ball's slot or exit");
    assert!(c.is_some(), "{mode}: a trip after the respawn (team {team})");
    if mode == "ctf" {
        // (blue slot 1 tagged to red, red holding slots 0, 1, 2: the lowest free is 3, exit 0)
        assert_eq!((a, to, team, c), (Some(1), 1, 1, Some(0)), "at its respawn the new team's lowest free slot");
    }
}
#[test]
fn route_tag_team_ctf() { tag_team("ctf") }
#[test]
fn route_tag_team_infect() { tag_team("infect") }
#[test]
fn route_tag_team_freeze() { tag_team("freeze") }
#[test]
fn route_tag_player_ctf() { tag_player("ctf") }
#[test]
fn route_tag_player_infect() { tag_player("infect") }
#[test]
fn route_tag_player_freeze() { tag_player("freeze") }


/// the live balls whose routing team is not their team, as (index, team, routing team)
fn r2_off(room: &Room) -> Vec<(usize, u8, u8)> {
    room.players.iter().enumerate()
        .filter(|(_, p)| p.alive && p.h >= 0 && p.team != 0 && super::portalroute::routing_team(p) != p.team)
        .map(|(i, p)| (i, p.team, super::portalroute::routing_team(p))).collect()
}
/// game 1: one ball tagged across, popped and respawned on its new team (rpin cleared there); then the next game
/// (reset_game, countdown, play). Returns the balls that route by another team than their own once play starts.
fn r2_next_game(route: &str, mode: &str, tag: bool) -> (Vec<(usize, u8, u8)>, Vec<(usize, u8, Option<i8>)>) {
    let mut room = room_n(&tag_map(route, mode), 6, 7);
    let i = (0..room.players.len()).find(|&k| room.players[k].team == 2 && room.players[k].alive).expect("a team 2 ball");
    let id = room.players[i].id;
    if tag {
        room.mode_team(i, 1);
        room.step();
        let k = room.idx(id).unwrap();
        room.pop(k, None, "test", None);
        let _ = on_ball(&mut room, id);
    }
    room.reset_game();
    room.start_countdown();
    room.phase_ends = room.tick + 1;
    for _ in 0..3000 {
        if room.phase == PHASE_PLAYING {
            break;
        }
        room.step();
    }
    room.step();
    let off = r2_off(&room);
    let mut exits = vec![];
    for &(k, team, _) in off.iter().take(2) {
        exits.push((k, team, ptrip(&mut room, k)));
    }
    (off, exits)
}
#[test]
fn route_r2_infect_next_game_team() {
    // Infection, Team portal: a ball that ended game 1 as a respawned zombie is moved back by infect_reset (mode_team on a
    // live, just spawned ball: rpin = the zombie team) and, if drawn a survivor, keeps routing by the zombies' team the
    // whole next game until it next respawns. Expected: no live ball routes by another team once play starts.
    let (off, exits) = r2_next_game("team", "infect", true);
    assert!(off.is_empty(), "next game: balls routing by another team (index, team, routing team): {off:?}; their Team exits (team t's own is (t-1)%3): {exits:?}");
}
#[test]
fn route_r2_infect_next_game_player() {
    let (off, exits) = r2_next_game("player", "infect", true);
    assert!(off.is_empty(), "next game: balls routing by another team: {off:?}; exits {exits:?}");
}
#[test]
fn route_r2_infect_next_game_ctl() {
    // control: the same next game with no tag in game 1 (infect), and the same tag in capture the flag
    let (off, _) = r2_next_game("team", "infect", false);
    assert!(off.is_empty(), "control infect no tag: {off:?}");
    let (off, _) = r2_next_game("team", "ctf", true);
    assert!(off.is_empty(), "control ctf tag: {off:?}");
}

/// a person's ball tagged across (alive, rpin set), the game carried (checkpoint, a fresh room restores it, the person
/// rejoins by key: their carried team, place and speed, alive): their Team exit before and after
fn r2_carry(route: &str, tag: bool) -> (Option<i8>, Option<i8>, u8, Option<u8>) {
    let m = tag_map(route, "ctf");
    let mut room = room_n(&m, 6, 7);
    let q = join_on(&mut room, "Q", 2, "kq");
    let a = ptrip(&mut room, q);
    if tag {
        room.mode_team(q, 1);
    }
    room.step();
    let rpin = room.players[room.idx(room.players[q].id).unwrap()].ext.rpin;
    let cp: Value = serde_json::from_str(&room.checkpoint(1000.0).to_string()).unwrap();
    let mut fresh = room_n(&m, 6, 77);
    fresh.restore(&cp, 1000.0);
    let qid = fresh.join_seat("Q", None, None, Some("kq".into()), false, None, None, false).unwrap();
    let k = on_ball(&mut fresh, qid);
    fresh.step();
    let team = fresh.players[k].team;
    let b = ptrip(&mut fresh, k);
    (a, b, team, rpin)
}
#[test]
fn route_r2_carry_keeps_routing_team() {
    // a rolling deploy mid-play: the checkpoint has no rpin, the rejoined ball is alive where it was on its new team and
    // routes by that team: its exit changed with no reset of the ball. Expected: the same exit (rpin carried).
    let (a, b, team, rpin) = r2_carry("team", true);
    assert_eq!(b, a, "Team: a carried tagged ball's exit changed (rejoined on team {team}, rpin before {rpin:?})");
}
#[test]
fn route_r2_carry_keeps_slot() {
    let (a, b, team, rpin) = r2_carry("player", true);
    assert_eq!(b, a, "Player: a carried tagged ball's exit changed (rejoined on team {team}, rpin before {rpin:?})");
}
#[test]
fn route_r2_carry_ctl() {
    let (a, b, _, _) = r2_carry("team", false);
    assert_eq!(b, a, "control Team: no tag, the carried ball's exit kept");
    let (a, b, _, _) = r2_carry("player", false);
    assert_eq!(b, a, "control Player: no tag, the carried ball's exit kept");
}

/// an old checkpoint (no `rp`, and the Turn counts' old key absent) restores as "not tagged": no panic, the ball routes by its team
#[test]
fn route_carry_old_checkpoint_restores() {
    let m = tag_map("team", "ctf");
    let mut room = room_n(&m, 6, 7);
    let q = join_on(&mut room, "Q", 2, "kq");
    let _ = ptrip(&mut room, q);
    room.mode_team(q, 1);
    room.step();
    let mut cp: Value = serde_json::from_str(&room.checkpoint(1000.0).to_string()).unwrap();
    let with = cp["balls"].as_array().unwrap().iter().filter(|b| b.get("rp").is_some()).count();
    assert_eq!(with, 1, "the tagged ball is saved with its routing team");
    for b in cp["balls"].as_array_mut().unwrap() {
        b.as_object_mut().unwrap().remove("rp");
    }
    let mut fresh = room_n(&m, 6, 77);
    fresh.restore(&cp, 1000.0);
    let qid = fresh.join_seat("Q", None, None, Some("kq".into()), false, None, None, false).unwrap();
    let k = on_ball(&mut fresh, qid);
    fresh.step();
    assert!(fresh.players[k].ext.rpin.is_none(), "an old checkpoint: not tagged");
    // a hostile `rp` (its own team, 3, a string) is left out
    for bad in [json!(fresh.players[k].team), json!(3), json!("x"), json!(-1)] {
        let mut c2 = cp.clone();
        for b in c2["balls"].as_array_mut().unwrap() {
            b["rp"] = bad.clone();
        }
        let mut f2 = room_n(&m, 6, 78);
        f2.restore(&c2, 1000.0);
        let id = f2.join_seat("Q", None, None, Some("kq".into()), false, None, None, false).unwrap();
        let k2 = on_ball(&mut f2, id);
        f2.step();
        assert!(f2.players[k2].ext.rpin.is_none(), "hostile rp {bad}: left out");
    }
}
