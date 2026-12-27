//! (test build only) score-blast: a Boostball goal's shockwave (boostball.rs blast_push, bb_blast_push, pred_bb_blast)
//! on Boostball's own maps (server-rs/maps/mini-boostball.json: Skyvault, the arena with a ceiling; mini-boostball-bowl:
//! the Bowl, banked open ground), each with a control that fails it: NO_BLAST (no shockwave), PRED_LEVEL (the
//! predictor's goal whenever the big ball is over an end zone), the page's word off.
//! blast-air (the same shockwave throws the balls up, blast_lift, bb_lift): NO_LIFT (along the floor only, as before)
//! and the page's word for it off are its controls.
use super::super::predict::Pred;
use super::*;
use serde_json::{json, Value};

const LEFT: u32 = 4;
const RIGHT: u32 = 8;
const BOOST: u32 = 256;
const SKY: &str = "mini-boostball";
const BOWL: &str = "mini-boostball-bowl";

fn map_of(file: &str) -> Value {
    serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{file}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap()
}
fn base_of(teams: &[u8]) -> Value {
    let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
    base["isPrivate"] = json!(true);
    base["settings"] = json!({ "bots": false });
    base["players"] = Value::Array(teams.iter().enumerate().map(|(i, t)| json!({ "name": format!("P{i}"), "team": t })).collect());
    base["fillTo"] = json!(teams.len());
    base
}
/// a Boostball room on `file` with these teams' balls, its round live (past the countdown), every ball parked far apart
/// on the floor by its own goal, still. The players' indexes in `teams`' order
fn live(file: &str, teams: &[u8]) -> (Room, Vec<usize>) {
    let (map, base) = (map_of(file), base_of(teams));
    let mut room = Room::from_map(&map, &base, teams).expect("map engine");
    room.start_countdown();
    room.phase_ends = room.tick + 1;
    for _ in 0..3000 {
        if room.phase == PHASE_PLAYING {
            break;
        }
        room.step();
    }
    assert_eq!(room.phase, PHASE_PLAYING, "{file}: the round started");
    room.step();
    let ks: Vec<usize> = (0..teams.len()).map(|i| room.players.iter().position(|p| p.name == format!("P{i}")).unwrap()).collect();
    for (n, &k) in ks.iter().enumerate() {
        put(&mut room, k, 20.0 + 4.0 * n as f64, 9.0, 0.0, 0.0);
    }
    (room, ks)
}
/// a ball on the floor at (x, y) going (vx, vy)
fn put(room: &mut Room, k: usize, x: f64, y: f64, vx: f64, vy: f64) {
    let h = room.players[k].h;
    room.sim.set_transform(h, x, y, 0.0);
    room.sim.set_velocity(h, vx, vy);
    room.sim.set_angular_velocity(h, 0.0);
    let p = &mut room.players[k];
    (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
}
/// the big ball at (x, y) going (vx, vy), on the floor, last touched by `by` (0: nobody)
fn put_big(room: &mut Room, x: f64, y: f64, vx: f64, vy: f64, by: u8) {
    let h = room.bb_ref().unwrap().h;
    room.sim.set_transform(h, x, y, 0.0);
    room.sim.set_velocity(h, vx, vy);
    room.sim.set_angular_velocity(h, 0.0);
    let d = room.bb();
    d.air = (0.0, 0.0, 0);
    d.last_touch = by;
}
fn net(room: &Room, team: u8) -> (f64, f64) {
    room.bb_ref().unwrap().goals[team as usize - 1]
}
fn at(room: &Room, k: usize) -> (f64, f64, f64, f64) {
    let b = room.sim.body(room.players[k].h);
    (b.px, b.py, b.vx, b.vy)
}
/// the big ball dropped on blue's net (team 2's) and one step: red scores. The goal's tick
fn score_blue_net(room: &mut Room, by: u8) -> u32 {
    let o = net(room, 2);
    let before = room.score[0];
    put_big(room, o.0, o.1, 0.0, 0.0, by);
    room.step();
    assert_eq!(room.score[0], before + 1, "red scored");
    room.bb_ref().unwrap().goal_at
}
/// a point `d` tiles out from blue's net toward the field, turned `deg` degrees off the line to the middle
fn out_from(room: &Room, d: f64, deg: f64) -> (f64, f64) {
    let o = net(room, 2);
    let s = room.bb_ref().unwrap().spot;
    let a = (s.1 - o.1).atan2(s.0 - o.0) + deg.to_radians();
    (o.0 + d * a.cos(), o.1 + d * a.sin())
}

/// the push itself (blast_push), no room: straight out, the most at the middle, less with distance, none at the reach;
/// a ball charging in is turned round; a ball leaving faster keeps its speed; speed across kept; the cap
#[test]
fn blast_push_shape() {
    let o = (61.5, 18.0);
    let out = (-1.0, 0.0);
    let sp = |d: f64| { let (vx, vy) = blast_push((o.0 - d, o.1, 0.0, 0.0), o, out).unwrap(); assert!(vy.abs() < 1e-12 && vx < 0.0); -vx };
    let near = sp(1e-6);
    assert!((near - BLAST_NEAR).abs() < 1e-3, "{near}");
    let mut last = near;
    for d in [1.0, 2.0, 4.0, 8.0, 15.0, 22.0, 29.0] {
        let s = sp(d);
        assert!(s < last && (s - BLAST_NEAR * (1.0 - d / BLAST_REACH)).abs() < 1e-9, "{d}: {s}");
        last = s;
    }
    assert!(blast_push((o.0 - BLAST_REACH, o.1, 0.0, 0.0), o, out).is_none() && blast_push((o.0 - 40.0, o.1, 3.0, 1.0), o, out).is_none());
    // (charging in at 11, 2 tiles out: turned round at the floor's speed)
    let (vx, _) = blast_push((o.0 - 2.0, o.1, 11.0, 0.0), o, out).unwrap();
    assert!((vx + BLAST_NEAR * (1.0 - 2.0 / BLAST_REACH)).abs() < 1e-9, "{vx}");
    // (leaving at 19 already, 10 tiles out: kept)
    assert_eq!(blast_push((o.0 - 10.0, o.1, -19.0, 0.0), o, out), Some((-19.0, 0.0)));
    // (across at 6, 3 tiles out: kept across, out at the floor's speed)
    let (vx, vy) = blast_push((o.0 - 3.0, o.1, 0.0, 6.0), o, out).unwrap();
    assert!((vy - 6.0).abs() < 1e-9 && (vx + BLAST_NEAR * 0.9).abs() < 1e-9, "{vx} {vy}");
    // (the cap: across at 18 by the middle: no faster than the cap or its own speed)
    let (vx, vy) = blast_push((o.0 - 0.5, o.1, 0.0, 18.0), o, out).unwrap();
    assert!((js_hypot(vx, vy) - BLAST_CAP).abs() < 1e-9, "{vx} {vy}");
    // (on the middle itself: the way out given)
    let (vx, vy) = blast_push((o.0, o.1, 0.0, 0.0), o, out).unwrap();
    assert!((vx + BLAST_NEAR).abs() < 1e-9 && vy == 0.0);
}

/// a goal in the room on both maps: every ball in reach, both teams and the scorer, leaves straight out from the net,
/// faster the nearer; one past the reach is untouched; the big ball is not pushed (to the bit, against NO_BLAST); the
/// ring's event says the reach. Control: NO_BLAST leaves every ball still
#[test]
fn goal_throws_everyone_out() {
    for file in [SKY, BOWL] {
        let run = |plant: bool| {
            NO_BLAST.with(|o| o.set(plant));
            // (the scorer is red, P0; blues P1 to P3; red P4 far off)
            let (mut room, ks) = live(file, &[1, 2, 2, 2, 1]);
            let ds = [2.5, 6.0, 12.0, 20.0, BLAST_REACH + 3.0];
            for (n, &k) in ks.iter().enumerate() {
                let (x, y) = out_from(&room, ds[n], [25.0, -25.0, 25.0, -25.0, 0.0][n]);
                put(&mut room, k, x, y, 0.0, 0.0);
            }
            let by = room.players[ks[0]].id;
            score_blue_net(&mut room, by);
            let o = net(&room, 2);
            let v: Vec<(f64, f64)> = ks.iter().map(|&k| { let (x, y, vx, vy) = at(&room, k); let (dx, dy) = (x - o.0, y - o.1); let d = js_hypot(dx, dy); (js_hypot(vx, vy), (vx * dx + vy * dy) / d / js_hypot(vx, vy).max(1e-9)) }).collect();
            let big = { let b = room.sim.body(room.bb_ref().unwrap().h); [b.px, b.py, b.vx, b.vy].map(f64::to_bits) };
            let ev = room.events.iter().find_map(|e| if let Event::BbBlast { r, team, .. } = e { Some((*r, *team)) } else { None });
            NO_BLAST.with(|o| o.set(false));
            (v, big, ev)
        };
        let (v, big, ev) = run(false);
        eprintln!("{file}: speeds and the share straight out after the goal {v:?}");
        for n in 0..4 {
            assert!(v[n].1 > 0.99, "{file} ball {n}: straight out ({:?})", v[n]);
            assert!(n == 0 || v[n].0 < v[n - 1].0, "{file} ball {n}: slower than the nearer one ({v:?})");
        }
        assert!(v[0].0 > 0.8 * BLAST_NEAR, "{file}: the scorer, by the net, thrown hard ({:?})", v[0]);
        assert!(v[4].0 < 0.05, "{file}: the one past the reach untouched ({:?})", v[4]);
        assert_eq!(ev, Some((BLAST_REACH, 1)), "{file}: the ring's event");
        let (v0, big0, _) = run(true);
        assert!(v0[..4].iter().all(|s| s.0 < 0.05), "{file} control: no shockwave, nobody moves ({v0:?})");
        assert_eq!(big, big0, "{file}: the big ball is not pushed");
    }
}

#[test]
fn goal_throw_distances() {
    for file in [SKY, BOWL] {
        let mut rows = vec![];
        for keys in [0, RIGHT, LEFT, RIGHT | BOOST] {
            for (d, deg) in [(2.5, 0.0), (2.5, 60.0), (5.0, 0.0), (5.0, -45.0), (10.0, 0.0), (10.0, 70.0), (20.0, 0.0)] {
                let (mut room, ks) = live(file, &[2, 1]);
                let (x, y) = out_from(&room, d, deg);
                let k = ks[0];
                put(&mut room, k, x, y, 0.0, 0.0);
                let goal = score_blue_net(&mut room, 0);
                let o = net(&room, 2);
                let (mut far, mut top, mut out) = (0.0f64, 0.0f64, false);
                while room.tick < goal + CELEBRATE - 1 {
                    room.players[k].keys = keys;
                    room.step();
                    let (x, y, vx, vy) = at(&room, k);
                    far = far.max(js_hypot(x - o.0, y - o.1));
                    top = top.max(js_hypot(vx, vy));
                    out |= !(0.0..64.0).contains(&x) || !(0.0..36.0).contains(&y) || (x < 4.0 || x > 60.0) && !(13.0..23.0).contains(&y);
                }
                let (x, y, _, _) = at(&room, k);
                rows.push(format!("{file} keys {keys:3} from {d:4.1} at {deg:4.0}: at the kickoff {:5.1} tiles out (furthest {far:5.1}, top speed {top:4.1})", js_hypot(x - o.0, y - o.1)));
                assert!(!out, "{file}: a ball left the field ({})", rows.last().unwrap());
                if keys == 0 && d <= 5.0 {
                    assert!(far >= 15.0, "{file}: thrown a good distance ({})", rows.last().unwrap());
                }
            }
        }
        for r in rows {
            eprintln!("{r}");
        }
    }
}

/// nobody pops: from the goal to the kickoff a ram (a ball boosting at 12 into an enemy's back) pops nobody. Control: the
/// same ram before any goal pops
#[test]
fn no_ram_pops_after_a_goal() {
    for file in [SKY, BOWL] {
        let ram = |goal: bool| {
            let (mut room, ks) = live(file, &[1, 2, 1]);
            if goal {
                let by = room.players[ks[2]].id;
                score_blue_net(&mut room, by);
                room.step();
            }
            let (a, v) = (ks[0], ks[1]);
            put(&mut room, a, 26.0, 8.0, 12.0, 0.0);
            put(&mut room, v, 29.0, 8.0, 0.0, 0.0);
            let mut popped = false;
            for _ in 0..40 {
                room.players[a].keys = RIGHT | BOOST;
                room.step();
                popped |= !room.players[v].alive;
            }
            popped
        };
        assert!(ram(false), "{file} control: the ram pops with no goal");
        assert!(!ram(true), "{file}: no ram pops between a goal and its kickoff");
    }
}

/// no second goal while the first is played out: the big ball dropped on the other net 1 s after a goal scores nothing
/// and throws nobody; after the kickoff and its hold the same drop scores (the control)
#[test]
fn no_second_goal_before_the_kickoff() {
    let (mut room, ks) = live(SKY, &[1, 2]);
    let by = room.players[ks[0]].id;
    let g = score_blue_net(&mut room, by);
    for _ in 0..60 {
        room.step();
    }
    let o = net(&room, 1);
    let (x, y) = (o.0 + 3.0, o.1 + 2.0);
    put(&mut room, ks[1], x, y, 0.0, 0.0);
    let blue = room.players[ks[1]].id;
    put_big(&mut room, o.0, o.1, 0.0, 0.0, blue);
    let score = room.score;
    room.step();
    let (_, _, vx, vy) = at(&room, ks[1]);
    assert_eq!(room.score, score, "no goal during the celebration");
    assert!(js_hypot(vx, vy) < 0.5, "nobody thrown ({vx} {vy})");
    while room.tick < g + CELEBRATE + KICKOFF + 2 {
        room.step();
    }
    put(&mut room, ks[1], x, y, 0.0, 0.0);
    let blue = room.players[ks[1]].id;
    put_big(&mut room, o.0, o.1, 0.0, 0.0, blue);
    room.step();
    assert_eq!(room.score[1], score[1] + 1, "control: after the kickoff it scores");
    let (_, _, vx, vy) = at(&room, ks[1]);
    assert!(js_hypot(vx, vy) > 10.0, "control: and throws ({vx} {vy})");
}

/// everything a replay starts from and ends on: each ball's body and air, the big ball's, the goal the mode data says
#[derive(Clone)]
struct Ball {
    id: u8,
    team: u8,
    body: [f64; 6],
    air: (f64, f64, u8, bool),
    damping: f64,
    jump_key: bool,
    boost: (u32, bool),
    keys: u32,
}
#[derive(Clone)]
struct Tick {
    tick: u32,
    balls: Vec<Ball>,
    big: ([f64; 6], (f64, f64, u8), f64),
    goal: u32,
}
fn tick_of(room: &Room, keys: &[(usize, u32)]) -> Tick {
    let balls = room.players.iter().enumerate().filter(|p| p.1.h >= 0).map(|(k, p)| {
        let b = room.sim.body(p.h);
        let a = room.sim.ground.as_ref().map_or_else(Default::default, |g| g.air_of(p.h));
        let key = keys.iter().find(|q| q.0 == k).map_or(0, |q| q.1);
        Ball { id: p.id, team: p.team, body: [b.px, b.py, b.angle, b.vx, b.vy, b.w], air: (a.z, a.vz, a.sf, a.up), damping: b.damping, jump_key: p.pw.jump_key, boost: (p.pw.boost, p.pw.boost_on), keys: key }
    }).collect();
    let d = room.bb_ref().unwrap();
    let b = room.sim.body(d.h);
    Tick { tick: room.tick, balls, big: ([b.px, b.py, b.angle, b.vx, b.vy, b.w], d.air, b.damping), goal: d.goal_at }
}
/// the room's own run: four balls about blue's net, the big ball rolled in by red; each ball's keys as held. Before the
/// first step and after each
fn room_run(file: &str, n: usize) -> (Value, Value, Vec<Tick>) {
    let teams = [1, 2, 2, 1];
    let (mut room, ks) = live(file, &teams);
    let o = net(&room, 2);
    let place = [(o.0 - 7.0, o.1 + 0.5, 6.0, 0.0), (o.0 - 2.5, o.1 - 3.0, 0.0, 0.0), (o.0 - 9.0, o.1 + 6.0, 2.0, -1.0), (o.0 - 16.0, o.1 - 7.0, 0.0, 0.0)];
    for (n, &k) in ks.iter().enumerate() {
        let p = place[n];
        put(&mut room, k, p.0, p.1, p.2, p.3);
    }
    let by = room.players[ks[0]].id;
    put_big(&mut room, o.0 - 5.0, o.1, 6.5, 0.0, by);
    let keys = [(ks[0], RIGHT), (ks[1], LEFT), (ks[2], 0), (ks[3], RIGHT)];
    let mut out = vec![tick_of(&room, &keys)];
    for _ in 0..n {
        for &(k, key) in &keys {
            room.players[k].keys = key;
        }
        room.step();
        out.push(tick_of(&room, &keys));
    }
    (map_of(file), base_of(&teams), out)
}
/// the page: after each tick every ball, the big ball and their heights put back where the room had them `lag` ticks
/// before, the goal's tick the page has then (`word`: the mode data's as of then, or 0 when it is late), and the ticks
/// since replayed (the step, then the room's bb_step, as minis/groupH.ts afterStep). `on`: the page's word for the
/// shockwave (RoomInfo.sb), `air` for its lift (RoomInfo.ba, blast-air). The furthest any ball's end is from the room's
/// (tiles: its place, its height, its speed over a tick), and the first tick it is more than 0.0001 off
fn page_run(file: &str, lag: usize, on: bool, air: bool, late: bool) -> (f64, Option<u32>, String) {
    let (map, base, want) = room_run(file, RUN);
    let mut p = Pred::open(&map, &base);
    let ph = &base["phys"];
    let puck = super::super::rally::PUCK_ID;
    p.big_ball(puck, BB_RADIUS, BB_DENSITY, ph["puckFriction"].as_f64().unwrap(), BB_RESTITUTION, BB_DAMPING, ph["angularDamping"].as_f64().unwrap(), BB_CAT as u32);
    for b in &want[0].balls {
        p.ball(b.id, b.team);
    }
    let (mut far, mut first, mut big_first) = (0.0f64, None, None);
    for t in 1..want.len() {
        // (lag 0: stepped straight through from the first tick)
        let k0 = if lag == 0 { t } else { t.saturating_sub(lag).max(1) };
        if lag > 0 || t == 1 {
            let s = &want[k0 - 1];
            for b in &s.balls {
                let v = b.body;
                p.set(b.id, true, v[0], v[1], v[2], v[3], v[4], v[5]);
                p.air(b.id, b.air.0, b.air.1, b.air.2, b.air.3, b.damping, b.jump_key);
                p.boost(b.id, b.boost.0, b.boost.1);
            }
            let v = s.big.0;
            p.set(puck, true, v[0], v[1], v[2], v[3], v[4], v[5]);
            p.room.pred_bb_in(s.big.1 .0, s.big.1 .1, s.big.2);
            p.room.pred_bb_sf(s.big.1 .2);
            p.room.pred_bb_goal(on, air, if late { 0 } else { s.goal });
        }
        for k in k0..=t {
            for b in &want[k].balls {
                p.keys(b.id, b.keys, (b.team as u32) << 8);
            }
            p.step(want[k].tick, PHASE_PLAYING);
            p.bb_step();
        }
        for b in &want[t].balls {
            let i = p.room.players.iter().position(|q| q.id == b.id).unwrap();
            let g = p.room.sim.body(p.room.players[i].h);
            let z = p.room.sim.ground.as_ref().map_or(0.0, |g| g.air_of(p.room.players[i].h).z);
            let d = js_hypot(g.px - b.body[0], g.py - b.body[1]).max(js_hypot(g.vx - b.body[3], g.vy - b.body[4]) / 60.0).max((z - b.air.0).abs());
            if d > 0.0001 && first.is_none() {
                first = Some(want[t].tick);
            }
            far = far.max(d);
        }
        let g = p.room.sim.body(p.room.pred_bb_h());
        let bd = js_hypot(g.px - want[t].big.0[0], g.py - want[t].big.0[1]);
        if bd > 0.0001 && big_first.is_none() {
            big_first = Some((want[t].tick, bd));
        }
    }
    let room_goal = want.iter().map(|t| t.goal).find(|&g| g != 0);
    (far, first, format!("room goal {room_goal:?}, predicted goal {}, big ball first off {big_first:?}", p.room.bb_ref().unwrap().goal_at))
}
const RUN: usize = 100;

/// the page's predictor plays the shockwave as the room does: replays put back 1, 2, 4 and 8 ticks every tick through a
/// goal end within 0.0001 tiles of the room (and its speeds within 0.006 tiles/s), with the mode data on time or late.
/// Controls: the page's word off (a room before score-blast) is 0.1 tiles or more off (a tick's speed, at lag 1); with the data late, a goal on the big
/// ball merely being over an end zone (PRED_LEVEL) pushes twice
#[test]
fn pred_blast_replays_as_the_room() {
    for file in [SKY, BOWL] {
        let (_, _, want) = room_run(file, RUN);
        let g = want.iter().map(|t| t.goal).find(|&g| g != 0).expect("a goal in the run");
        assert!(g > want[0].tick + 8 && g + 40 < want.last().unwrap().tick, "{file}: the goal at {g} with room to replay round it");
        let (far, first, why) = page_run(file, 0, true, true, false);
        eprintln!("{file} straight: furthest {far:.7} first off {first:?}; {why}");
        assert!(far < 0.0001, "{file}: stepped straight through, the predictor is not the room: {far} at {first:?}; {why}");
        for lag in [1, 2, 4, 8] {
            for late in [false, true] {
                let (far, first, why) = page_run(file, lag, true, true, late);
                eprintln!("{file} lag {lag} late {late}: furthest {far:.7} first off {first:?}; {why}");
                assert!(far < 0.0001, "{file} lag {lag} late {late}: the replay left the room: {far} from {first:?}; {why}");
            }
            let (far0, _, _) = page_run(file, lag, false, false, false);
            assert!(far0 > 0.1, "{file} lag {lag} control: the page's word off saw nothing: {far0}");
            // (blast-air's control: the page's word for the lift off, a room that throws the balls up: off by their height)
            let (far2, first2, _) = page_run(file, lag, true, false, false);
            eprintln!("{file} lag {lag} control (no lift on the page): furthest {far2:.4} first off {first2:?}");
            assert!(far2 > 0.1, "{file} lag {lag} control: the page's word for the lift off saw nothing: {far2}");
            PRED_LEVEL.with(|o| o.set(true));
            let (far1, _, _) = page_run(file, lag, true, true, true);
            PRED_LEVEL.with(|o| o.set(false));
            assert!(far1 > 0.01, "{file} lag {lag} control: a goal on any tick over the end zone, data late, saw nothing: {far1}");
        }
    }
}

#[test]
fn pred_blast_replays_on_layered_maps() {
    for file in ["lshell-bowl", "lshell-boost"] {
        let (map, base) = (map_of(file), base_of(&[1, 2, 2, 1]));
        assert!(map["layers"].as_array().map_or(false, |l| !l.is_empty()), "{file}: a layered map");
        let room = live(file, &[1, 2, 2, 1]).0;
        let goals = room.bb_ref().unwrap().goals;
        assert!(goals[0].0 > 1.0 && goals[1].0 > 1.0, "{file}: the room's goals {goals:?}");
        let p = Pred::open(&map, &base);
        assert_eq!(p.room.bb_ref().unwrap().goals, goals, "{file}: the predictor's room has the room's goals");
        let (_, _, want) = room_run(file, RUN);
        let g = want.iter().map(|t| t.goal).find(|&g| g != 0).expect("a goal in the run");
        assert!(g > want[0].tick + 8 && g + 40 < want.last().unwrap().tick, "{file}: the goal at {g} with room to replay round it");
        for lag in [1, 2, 4, 8] {
            let (far, first, why) = page_run(file, lag, true, true, false);
            eprintln!("{file} lag {lag}: furthest {far:.7} first off {first:?}; {why}");
            assert!(far < 0.0001, "{file} lag {lag}: the replay left the room: {far} from {first:?}; {why}");
            LAYER_NO_SPOT.with(|o| o.set(true));
            let (far0, first0, why0) = page_run(file, lag, true, true, false);
            let p0 = Pred::open(&map, &base);
            let g0 = p0.room.bb_ref().unwrap().goals;
            LAYER_NO_SPOT.with(|o| o.set(false));
            eprintln!("{file} lag {lag} control (no spot, goals {g0:?}): furthest {far0:.4} first off {first0:?}; {why0}");
            assert!(far0 > 0.1, "{file} lag {lag} control: without the spot the replay saw nothing: {far0}");
        }
    }
}

/// (blast-air) the lift itself (blast_lift), no room: BLAST_LIFT at the middle, falling in a straight line to nothing at
/// the reach (the push's own falloff), none under BLAST_LIFT_MIN; an arena's ceiling cuts it so the throw alone tops out
/// BLAST_CEIL_GAP under it; with no more room than that, none
#[test]
fn blast_lift_shape() {
    assert!((blast_lift(0.0, None, 26.0).unwrap() - BLAST_LIFT).abs() < 1e-12);
    let mut last = BLAST_LIFT;
    for d in [1.0, 4.0, 10.0, 20.0, 25.0] {
        let up = blast_lift(d, None, 26.0).unwrap();
        assert!(up < last && (up - BLAST_LIFT * (1.0 - d / BLAST_REACH)).abs() < 1e-12, "{d}: {up}");
        last = up;
    }
    // (the ring's far edge: under the least lift, none; at and past the reach, none)
    let edge = BLAST_REACH * (1.0 - BLAST_LIFT_MIN / BLAST_LIFT);
    assert!(blast_lift(edge - 0.01, None, 26.0).is_some() && blast_lift(edge + 0.01, None, 26.0).is_none(), "{edge}");
    assert!(blast_lift(BLAST_REACH, None, 26.0).is_none() && blast_lift(40.0, None, 26.0).is_none() && blast_lift(f64::NAN, None, 26.0).is_none());
    // (an arena: from Skyvault's floor (ceiling 12, a ball 0.95 across: 11.05 of room) no cut; 3 tiles under it, cut so
    // the throw tops out BLAST_CEIL_GAP under the ceiling, v * v = 2 g (room - gap))
    let g = super::super::shell::GRAVITY;
    assert_eq!(blast_lift(0.0, Some(11.05), g), Some(BLAST_LIFT));
    let up = blast_lift(0.0, Some(3.0), g).unwrap();
    assert!(up < BLAST_LIFT && (up * up / (2.0 * g) - (3.0 - BLAST_CEIL_GAP)).abs() < 1e-9, "{up}");
    assert!(blast_lift(0.0, Some(BLAST_CEIL_GAP), g).is_none() && blast_lift(0.0, Some(-1.0), g).is_none());
}

/// (blast-air) a goal in the room on both maps: every ball the shockwave pushes is thrown up too, the nearer the higher.
/// On the open floor its climb is the lift by its distance (on the Bowl's terrain over the ground's own climb under it),
/// with the air's drag, in the air's collision group on open ground (in the arena only the drag); the one past the reach
/// stays on the floor; the speeds along the floor are the push's, to the bit. Control: NO_LIFT (as before blast-air)
/// leaves every ball on the floor
#[test]
fn goal_throws_everyone_up() {
    for file in [SKY, BOWL] {
        let run = |plant: bool| {
            NO_LIFT.with(|o| o.set(plant));
            // (the scorer is red, P0; blues P1 to P3; red P4 past the reach)
            let (mut room, ks) = live(file, &[1, 2, 2, 2, 1]);
            // (8 tiles out, not 6: in Skyvault 6 out at 25 degrees is on the end wall's curve, off the floor)
            let ds = [2.5, 8.0, 12.0, 20.0, BLAST_REACH + 3.0];
            for (n, &k) in ks.iter().enumerate() {
                let (x, y) = out_from(&room, ds[n], [25.0, -25.0, 25.0, -25.0, 0.0][n]);
                put(&mut room, k, x, y, 0.0, 0.0);
            }
            let by = room.players[ks[0]].id;
            score_blue_net(&mut room, by);
            let o = net(&room, 2);
            let g = room.sim.ground.as_ref().expect("Boostball's maps have air");
            // (distance, z, climb over the ground's own under it, in the air's group, speed bits, drag)
            let rows: Vec<(f64, f64, f64, bool, [u64; 2], f64)> = ks.iter().map(|&k| {
                let h = room.players[k].h;
                let (x, y, vx, vy) = at(&room, k);
                let a = g.air_of(h);
                let gvz = if g.real() && !g.shell { let s = g.slope_l(room.players[k].pw.fl.floor, x, y); s.hx * vx + s.hy * vy } else { 0.0 };
                (js_hypot(x - o.0, y - o.1), a.z, a.vz - gvz, a.up, [vx.to_bits(), vy.to_bits()], room.sim.bodies[h as usize].damping)
            }).collect();
            let (shell, ad) = (g.shell, g.air_damping);
            NO_LIFT.with(|o| o.set(false));
            (rows, shell, ad)
        };
        let (v, shell, ad) = run(false);
        eprintln!("{file}: (distance, z, climb over the ground's, up, speed bits, drag) after the goal {v:?}");
        for n in 0..4 {
            assert!(v[n].1 > 0.0, "{file} ball {n}: thrown up ({:?})", v[n]);
        }
        assert!(v[0].2 > 0.5 * BLAST_LIFT, "{file}: the scorer, by the net, thrown up hard ({:?})", v[0]);
        for n in 1..4 {
            let want = BLAST_LIFT * (1.0 - v[n].0 / BLAST_REACH);
            assert!((v[n].2 - want).abs() < 1e-9, "{file} ball {n}: its climb the lift by its distance, {want} ({:?})", v[n]);
            assert_eq!(v[n].3, !shell, "{file} ball {n}: in the air's group on open ground only ({:?})", v[n]);
            assert_eq!(v[n].5, ad, "{file} ball {n}: the air's drag ({:?})", v[n]);
        }
        for n in 2..4 {
            assert!(v[n].2 < v[n - 1].2, "{file} ball {n}: lower than the nearer one ({v:?})");
        }
        assert!(v[4].1 == 0.0 && !v[4].3, "{file}: the one past the reach stays on the floor ({:?})", v[4]);
        let (v0, _, _) = run(true);
        for n in 1..5 {
            // (no climb of its own over the ground's and not in the air's group; the Bowl's terrain may still lift a pushed
            // ball a hair, z 1e-6 at the ground's own climb, as on main: boostball.rs TERRAIN_LIFT)
            assert!(v0[n].1 <= 1e-6 && v0[n].2.abs() < 1e-9 && !v0[n].3, "{file} ball {n} control: no lift, on the floor ({:?})", v0[n]);
        }
        for n in 0..5 {
            assert_eq!(v[n].4, v0[n].4, "{file} ball {n}: the push along the floor is the same with the lift");
        }
    }
}

/// (blast-air) how high the throw goes and the ceiling. Skyvault: a ball let go 8 tiles out rises at least 80% of the
/// lift's height (v * v / 2 g, the air's drag aside) and is back down before the kickoff; a ball already 9 tiles up, 8
/// out, is cut so it tops out under the ceiling (at most BLAST_CEIL_GAP under it, never touching it), where the control
/// (NO_LIFT) only falls. The Bowl: the ball 8 out leaves the ground (heights printed)
#[test]
fn thrown_up_heights_and_the_ceiling() {
    let g = super::super::shell::GRAVITY;
    for file in [SKY, BOWL] {
        for plant in [false, true] {
            NO_LIFT.with(|o| o.set(plant));
            let (mut room, ks) = live(file, &[2, 1, 1]);
            let (a, b) = (ks[0], ks[1]);
            let (x, y) = out_from(&room, 8.0, -30.0);
            put(&mut room, a, x, y, 0.0, 0.0);
            let (x, y) = out_from(&room, 8.0, 30.0);
            put(&mut room, b, x, y, 0.0, 0.0);
            let shell = room.sim.shell.clone();
            if shell.is_some() {
                let h = room.players[b].h;
                room.sim.ground.as_mut().unwrap().air.insert(h, air::Air { z: 9.0, vz: 0.0, up: false, sf: 0 });
            }
            let goal = score_blue_net(&mut room, 0);
            let air_of = |room: &Room, k: usize| room.sim.ground.as_ref().unwrap().air_of(room.players[k].h);
            let z0 = air_of(&room, b).z;
            let (mut top_a, mut top_b, mut down_a, mut roof) = (0.0f64, 0.0f64, false, false);
            while room.tick < goal + CELEBRATE - 1 {
                room.step();
                let (pa, pb) = (air_of(&room, a), air_of(&room, b));
                top_a = top_a.max(pa.z);
                top_b = top_b.max(pb.z);
                down_a |= top_a > 0.0 && pa.z <= 0.0;
                roof |= pb.sf == 1 && pb.z > 8.0;
            }
            NO_LIFT.with(|o| o.set(false));
            eprintln!("{file} lift {}: the ball 8 out from the floor tops out {top_a:.3} (down again {down_a}); the one 9 up ({z0:.3} after the goal's step) {top_b:.3}, at the ceiling {roof}", !plant);
            let Some(s) = shell else {
                if !plant {
                    assert!(top_a > 0.5, "{file}: the ball 8 out leaves the ground ({top_a})");
                }
                continue;
            };
            let r = room.radius_of(b);
            if plant {
                assert!(top_a <= 1e-6, "{file} control: no lift, the ball 8 out stays on the floor, a terrain hair at most ({top_a})");
                assert!(top_b <= z0 + 1e-9, "{file} control: the one up high only falls ({top_b} from {z0})");
                continue;
            }
            let up = BLAST_LIFT * (1.0 - 8.0 / BLAST_REACH);
            assert!(top_a >= 0.8 * up * up / (2.0 * g), "{file}: the ball 8 out thrown high ({top_a})");
            assert!(down_a, "{file}: and back down before the kickoff");
            assert!(top_b > z0 + 0.5, "{file}: the one up high thrown higher ({top_b} from {z0})");
            assert!(top_b <= s.h - 2.0 * r - BLAST_CEIL_GAP + 0.05 && !roof, "{file}: under the ceiling, never touching it ({top_b}, {roof})");
        }
    }
}

/// (blast-air) the room's word for the page (RoomInfo.ba, bb_blast_air_room) on both maps, none with NO_LIFT; a page's
/// predictor lifts only on the page's word (pred_bb_goal's `air`, the bit RoomInfo.ba sets)
#[test]
fn the_word_for_the_page() {
    for file in [SKY, BOWL] {
        let (room, _) = live(file, &[1, 2]);
        assert!(room.bb_blast_air_room(), "{file}: a server's Boostball room says ba");
        NO_LIFT.with(|o| o.set(true));
        assert!(!room.bb_blast_air_room(), "{file} control: not without the lift");
        NO_LIFT.with(|o| o.set(false));
        let mut p = Pred::open(&map_of(file), &base_of(&[1, 2]));
        assert!(!p.room.bb_blast_air_room(), "{file}: a predictor's room lifts only on the page's word");
        p.room.pred_bb_goal(true, true, 0);
        assert!(p.room.bb_blast_air_room(), "{file}: the page's word on");
        p.room.pred_bb_goal(true, false, 0);
        assert!(!p.room.bb_blast_air_room(), "{file}: the page's word off (a room before blast-air)");
    }
}
