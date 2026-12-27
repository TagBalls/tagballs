use super::ball_stand_test::place;
use super::j3_page_test::{page_fix_from, row};
use super::predict::Pred;
use super::{base, Room, PHASE_PLAYING};
use crate::sim::{KEY_LEFT, KEY_RIGHT};
use serde_json::{json, Value};

const KEY_JUMP: u32 = 128;
const KEY_ACTION: u32 = 16;
/// ticks of play after the act before Right is held (the landing, and a kickoff's or line-up's hold)
const IDLE: usize = 240;
const ROLL: usize = 30;

pub(crate) fn map_file(f: &str) -> Value {
    let mut m: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{f}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    m["jump"] = json!(true);
    m
}
/// the lab box of jump3d_fix3_test.rs (24 x 16, open floor, spawns at the corners), with `put` tiles
fn box_map(put: &[(usize, usize, char)]) -> Value {
    let w = 24;
    let mut rows: Vec<Vec<char>> = vec!["#".repeat(w).chars().collect()];
    for y in 1..15 {
        let mut r: Vec<char> = format!("#{}#", ".".repeat(w - 2)).chars().collect();
        if y == 2 {
            r[2] = 'R';
            r[21] = 'B';
        }
        if y == 12 {
            r[2] = 'r';
            r[21] = 'b';
        }
        for &(x, yy, c) in put {
            if yy == y {
                r[x] = c;
            }
        }
        rows.push(r);
    }
    rows.push("#".repeat(w).chars().collect());
    let tiles: Vec<String> = rows.into_iter().map(|r| r.into_iter().collect()).collect();
    json!({ "id": "mode-lab", "name": "Mode lab", "author": "test", "mode": "ctf", "tiles": tiles, "jump": true })
}
/// a room on `map` with these teams' balls (P0, P1, ...), its round live, the rule set `rule`, extra rules merged
pub(crate) fn live(map: &Value, teams: &[u8], rule: u32, extra: Value) -> (Room, Value, Vec<usize>) {
    let mut rules = json!({ "jump3d": rule });
    if let Some(o) = extra.as_object() {
        for (k, v) in o {
            rules[k] = v.clone();
        }
    }
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": rules.clone() } }));
    b["players"] = Value::Array(teams.iter().enumerate().map(|(i, t)| json!({ "name": format!("P{i}"), "team": t })).collect());
    let mut room = Room::from_map(map, &b, teams).expect("map engine");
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
    let ks: Vec<usize> = (0..teams.len()).map(|i| room.players.iter().position(|p| p.name == format!("P{i}")).unwrap()).collect();
    (room, b, ks)
}
pub(crate) fn step_keys(room: &mut Room, ks: &[(usize, u32)]) {
    for p in room.players.iter_mut() {
        p.keys = 0;
    }
    for &(k, v) in ks {
        room.players[k].keys = v;
    }
    room.step();
}
/// ball k jumps (Jump held 2 ticks) and n ticks pass: it must be in the air
pub(crate) fn lead(room: &mut Room, k: usize, n: usize, also: u32, tag: &str) {
    for t in 0..n {
        step_keys(room, &[(k, also | if t < 2 { KEY_JUMP } else { 0 })]);
    }
    assert!(room.flying(k), "{tag}: in the air when the mode acts");
}
pub(crate) fn xy(room: &Room, k: usize) -> (f64, f64) {
    let b = room.sim.body(room.players[k].h);
    (b.px, b.py)
}

/// after the act (its tick just stepped): the page opened from this snapshot, then IDLE ticks still and ROLL with Right
/// for ball k, server and page side by side
pub(crate) struct Out {
    pub after: (f64, f64),
    landed: (f64, f64),
    rolled: f64,
    page_first_diff: Option<usize>,
    air_ticks: usize,
}
pub(crate) fn finish(tag: &str, rule: u32, map: &Value, b: &Value, room: &mut Room, k: usize) -> Out {
    let after = xy(room, k);
    let mut p = Pred::open(map, b);
    p.jump3d(rule == 1);
    for q in room.players.iter() {
        if q.team != 0 && q.h >= 0 {
            p.ball(q.id, q.team);
        }
    }
    for i in 0..room.players.len() {
        if room.players[i].team != 0 && room.players[i].h >= 0 {
            page_fix_from(&mut p, room, i);
        }
    }
    let id = room.players[k].id;
    let h = room.players[k].h;
    let mut diff = None;
    let mut air_ticks = room.flying(k) as usize;
    let mut landed = after;
    let mut x0 = 0.0;
    // (the roll toward the map's middle: Right on its left half, Left on its right half)
    let mut roll = KEY_RIGHT;
    for t in 0..IDLE + ROLL {
        let key = if t >= IDLE { roll } else { 0 };
        if t == IDLE {
            landed = xy(room, k);
            x0 = landed.0;
            if landed.0 > room.w as f64 / 2.0 {
                roll = KEY_LEFT;
            }
            assert!(!room.flying(k) && room.players[k].alive, "{tag} rule {rule}: back on the floor");
            assert!(!room.sim.bodies[h as usize].air3d, "{tag} rule {rule}: not air3d");
            if let Some(e) = room.eng.as_ref() {
                assert!(e.airborne(h).is_none(), "{tag} rule {rule}: no flight left in the engine");
            }
        }
        for q in room.players.iter() {
            if q.team != 0 && q.h >= 0 {
                p.keys(q.id, if q.id == id { key } else { 0 }, 0);
            }
        }
        p.step(room.tick + 1, room.phase);
        step_keys(room, &[(k, key)]);
        air_ticks += room.flying(k) as usize;
        let pi = p.room.players.iter().position(|x| x.id == id).unwrap();
        if diff.is_none() && row(&p.room, p.room.players[pi].h) != row(room, h) {
            diff = Some(t + 1);
        }
    }
    let rolled = (xy(room, k).0 - x0).abs();
    eprintln!("j3mode {tag} rule {rule}: after ({:.4}, {:.4}) landed ({:.4}, {:.4}) rolled {rolled:.4} air {air_ticks} page first differing {diff:?}", after.0, after.1, landed.0, landed.1);
    Out { after, landed, rolled, page_first_diff: diff, air_ticks }
}
/// rule on against rule off: `tol` for the place the tick after the act (the mode's own move: 0.01 as the kept teleport
/// test; a mode that leaves the flyer alone: its flight's own drift), 1.5 tiles for where it landed (the flights'
/// drags differ, as jump3d_fix3_test's tiles), both roll, the page equal to the server in both
pub(crate) fn judge(tag: &str, on: &Out, off: &Out, tol: f64) {
    let d = |a: (f64, f64), b: (f64, f64)| ((a.0 - b.0).powi(2) + (a.1 - b.1).powi(2)).sqrt();
    let (da, dl, dr) = (d(on.after, off.after), d(on.landed, off.landed), (on.rolled - off.rolled).abs());
    eprintln!("j3mode {tag}: after {da:.4} apart (tol {tol}), landed {dl:.4} apart, rolled {:.4} vs {:.4}", on.rolled, off.rolled);
    assert!(da < tol, "{tag}: where the mode left it, as the control ({da})");
    assert!(dl < 1.5, "{tag}: landed as the control ({dl})");
    // (0.1: a hockey ball rolls 0.18 in 30 ticks from its line-up spot, rule on and off alike)
    assert!(on.rolled > 0.1 && off.rolled > 0.1 && dr < 0.05, "{tag}: rolls under its key as the control");
    assert_eq!(on.page_first_diff, None, "{tag}: page vs server, rule on");
    assert_eq!(off.page_first_diff, None, "{tag}: page vs server, rule off");
    let _ = (on.air_ticks, off.air_ticks);
}

/// a trap: a moving floor (traps.rs movers_before, mfloor on a track, as hazards-e.json) under a ball that jumped off
/// it: it carries no ball in the air, rule on or off
#[test]
fn j3mode_trap_moving_floor() {
    let mut map = box_map(&[]);
    map["tracks"] = json!([{ "id": "mf", "pts": [[8, 7.5], [16, 7.5]], "speed": 1.5 }]);
    map["objects"] = json!([{ "id": "mf", "kind": "mfloor", "x": 8, "y": 7.5, "angle": 0, "w": 3, "h": 2, "params": { "track": "mf" } }]);
    let run = |rule: u32| {
        let (mut room, b, ks) = live(&map, &[1, 2], rule, json!({}));
        place(&mut room, ks[1], 20.5, 12.5, 0.0, 0.0);
        let f = room.traps.mover_pose(0, room.tick as f64, &room.feats);
        place(&mut room, ks[0], f.0, f.1, 0.0, 0.0);
        step_keys(&mut room, &[]);
        let a = xy(&room, ks[0]);
        for t in 0..5 {
            step_keys(&mut room, &[(ks[0], if t < 2 { KEY_JUMP } else { 0 })]);
            let f = room.traps.mover_pose(0, room.tick as f64, &room.feats);
            eprintln!("j3mode trap rule {rule} t{t}: floor x {:.4} ball x {:.4} flying {} airborne {}", f.0, xy(&room, ks[0]).0, room.flying(ks[0]), room.airborne(ks[0]));
        }
        assert!(room.flying(ks[0]), "trap: in the air");
        let z0 = xy(&room, ks[0]).0;
        let f2 = room.traps.mover_pose(0, room.tick as f64, &room.feats);
        let z = xy(&room, ks[0]);
        assert_eq!(z.0.to_bits(), z0.to_bits(), "trap rule {rule}: never carried in the air");
        eprintln!("j3mode trap rule {rule}: floor at ({:.3}, {:.3}), ball from ({:.4}, {:.4}) to ({:.4}, {:.4})", f2.0, f2.1, a.0, a.1, z.0, z.1);
        (finish("trap", rule, &map, &b, &mut room, ks[0]), z.0 - a.0)
    };
    let ((on, c1), (off, c0)) = (run(1), run(0));
    // (finding w29 B, fixed w30: the takeoff tick. The floor carried the rule-on ball one tick's move (0.025) on the tick
    // Jump is pressed; now a takeoff asked this tick is up before the movers, as today's hop's ball is)
    eprintln!("j3mode trap: carried at takeoff {c1:e} / control {c0:e}");
    assert!(c1 == 0.0 && c0 == 0.0, "trap: no carry at takeoff, as the control");
    let shift = |o: &Out| Out { after: (o.after.0 - c1, o.after.1), landed: (o.landed.0 - c1, o.landed.1), rolled: o.rolled, page_first_diff: o.page_first_diff, air_ticks: o.air_ticks };
    judge("trap", &shift(&on), &off, 0.01);
}

/// the swap pad (swappad.rs pad_rule, pad_swap; pads '-' paired as portals): a ball put on one pad while P0 flies over
/// the other (P0 not slingable: no swap), and P0 flying over a pad while the other ball sits on its pair
#[test]
fn j3mode_swap_pad() {
    let mut map = box_map(&[(4, 7, '-'), (14, 7, '-')]);
    map["portals"] = json!([[[4, 7], [14, 7]]]);
    for (tag, mine) in [("swap other", 14.5), ("swap self", 4.5)] {
        let run = |rule: u32| {
            let (mut room, b, ks) = live(&map, &[1, 2], rule, json!({}));
            place(&mut room, ks[1], 20.5, 12.5, 0.0, 0.0);
            place(&mut room, ks[0], mine, 7.5, 0.0, 0.0);
            lead(&mut room, ks[0], 4, 0, &format!("{tag} rule {rule}"));
            let other = if mine > 10.0 { 4.5 } else { 14.5 };
            place(&mut room, ks[1], other, 7.5, 0.0, 0.0);
            step_keys(&mut room, &[]);
            let o = xy(&room, ks[1]);
            eprintln!("j3mode {tag} rule {rule}: the other ball at ({:.4}, {:.4})", o.0, o.1);
            // (then off the pads, so the flyer's landing on one swaps nothing: the window is the flyer's own)
            place(&mut room, ks[1], 20.5, 12.5, 0.0, 0.0);
            (finish(tag, rule, &map, &b, &mut room, ks[0]), o)
        };
        let ((on, o1), (off, o0)) = (run(1), run(0));
        assert!((o1.0 - o0.0).abs() < 0.01 && (o1.1 - o0.1).abs() < 0.01, "{tag}: the other ball as the control");
        judge(tag, &on, &off, 0.01);
    }
}

/// the cannon (cannon.rs; its lab's 'V' aimed right, pieceOpts dir 0): a ball rolling at 3 tiles/s jumps over it (an
/// airborne ball is never taken), and a ball fired from it that jumps as it leaves: its horizontal speed as the control
#[test]
fn j3mode_cannon() {
    let mut map = box_map(&[(10, 7, 'V')]);
    map["pieceOpts"] = json!({ "10,7": { "dir": 0 } });
    let over = |rule: u32| {
        let (mut room, b, ks) = live(&map, &[1, 2], rule, json!({}));
        place(&mut room, ks[1], 20.5, 12.5, 0.0, 0.0);
        place(&mut room, ks[0], 9.95, 7.5, 3.0, 0.0);
        lead(&mut room, ks[0], 3, 0, &format!("cannon over rule {rule}"));
        let mut taken = false;
        for _ in 0..20 {
            step_keys(&mut room, &[]);
            taken |= room.players[ks[0]].pw.cn.can != 0;
        }
        (finish("cannon over", rule, &map, &b, &mut room, ks[0]), taken)
    };
    let ((on, t1), (off, t0)) = (over(1), over(0));
    eprintln!("j3mode cannon over: taken {t1} / control {t0}");
    assert_eq!(t1, t0, "cannon over: taken as the control");
    judge("cannon over", &on, &off, 1.5);
    // (fired: its exit speed is the mode's move; the speed after, in the air, is the flight's: see the strict test)
    let ((on, v1), (off, v0)) = (cannon_fired(&map, 1), cannon_fired(&map, 0));
    assert_eq!(v1[0].to_bits(), v0[0].to_bits(), "cannon fired: the speed it leaves at, as the control");
    let dv = v1.iter().zip(&v0).map(|(a, b)| (a - b).abs()).fold(0.0, f64::max);
    eprintln!("j3mode cannon fired: exit speed {:.4} both; horizontal speed at most {dv:.4} from the control over 12 ticks", v1[0]);
    judge("cannon fired", &on, &off, 1.5);
}

/// (finding w29 A, fixed w30) a ball fired from the cannon that jumps as it leaves: its horizontal speed tick by tick
/// as the control's (today's hop: the air's drag, no keys), for 12 and 40 ticks; it was 11.1550 vs 12.1190 at tick 12
/// (the engine flew it with the floor's drag)
#[test]
fn j3mode_cannon_fired_speed_strict() {
    let mut map = box_map(&[(10, 7, 'V')]);
    map["pieceOpts"] = json!({ "10,7": { "dir": 0 } });
    for n in [12, 40] {
        let ((_, v1), (_, v0)) = (cannon_fired_n(&map, 1, n), cannon_fired_n(&map, 0, n));
        for (t, (a, b)) in v1.iter().zip(&v0).enumerate() {
            eprintln!("j3mode cannon strict n{n} t{t}: rule off {b:.6} rule on {a:.6} ratio {:.8}", a / b);
        }
        let dv = v1.iter().zip(&v0).map(|(a, b)| (a - b).abs()).fold(0.0, f64::max);
        eprintln!("j3mode cannon strict n{n}: at most {dv:e} apart");
        assert!(dv < 1e-4, "cannon fired: horizontal speed as the control ({dv}, {n} ticks)");
    }
}

fn cannon_fired(map: &Value, rule: u32) -> (Out, Vec<f64>) {
    cannon_fired_n(map, rule, 12)
}
// (fired: rolled in on the floor, the action key charged 10 ticks, Jump held as it leaves)
fn cannon_fired_n(map: &Value, rule: u32, n: usize) -> (Out, Vec<f64>) {
    let (mut room, b, ks) = live(map, &[1, 2], rule, json!({}));
    place(&mut room, ks[1], 20.5, 12.5, 0.0, 0.0);
    place(&mut room, ks[0], 9.6, 7.5, 3.0, 0.0);
    for _ in 0..60 {
        step_keys(&mut room, &[]);
        if room.players[ks[0]].pw.cn.can != 0 {
            break;
        }
    }
    assert!(room.players[ks[0]].pw.cn.can != 0, "taken in");
    for _ in 0..4 {
        step_keys(&mut room, &[]);
    }
    for _ in 0..10 {
        step_keys(&mut room, &[(ks[0], KEY_ACTION)]);
    }
    let mut v = vec![];
    let mut air = 0;
    for _ in 0..n {
        step_keys(&mut room, &[(ks[0], KEY_JUMP)]);
        air += room.flying(ks[0]) as usize;
        let bb = room.sim.body(room.players[ks[0]].h);
        v.push(bb.vx.hypot(bb.vy));
    }
    eprintln!("j3mode cannon fired rule {rule}: {air} of {n} ticks in the air, horizontal speed {:.4} .. {:.4}", v[0], v[n - 1]);
    (finish("cannon fired", rule, map, &b, &mut room, ks[0]), v)
}


/// a hockey goal's reset (hockey.rs: the puck in an end zone; lineUp: everyone back on a spawn, mode_respawn) with P0
/// in the air
#[test]
fn j3mode_hockey_goal_reset() {
    let map = map_file("r3f-hockey");
    let run = |rule: u32| {
        let (mut room, b, ks) = live(&map, &[1, 2], rule, json!({}));
        let ez = room.feats.iter().position(|f| f.kind == super::FeatKind::Endzone).expect("an end zone");
        let (ex, ey) = (room.feats[ez].cx, room.feats[ez].cy);
        let ph = room.hockey_puck().expect("a puck");
        lead(&mut room, ks[0], 4, 0, &format!("hockey rule {rule}"));
        let s = room.score;
        room.sim.set_transform(ph, ex, ey, 0.0);
        room.sim.set_velocity(ph, 0.0, 0.0);
        step_keys(&mut room, &[]);
        assert!(room.score != s, "hockey rule {rule}: a goal");
        finish("hockey reset", rule, &map, &b, &mut room, ks[0])
    };
    let (on, off) = (run(1), run(0));
    judge("hockey reset", &on, &off, 0.01);
}

/// join placement (room.join, joinplace.rs): a person joins blue while P0 is in the air; the joiner placed as in the
/// control, P0 lands as in the control
#[test]
fn j3mode_join_placement() {
    let map = box_map(&[]);
    let run = |rule: u32| {
        let (mut room, b, ks) = live(&map, &[1, 2], rule, json!({}));
        place(&mut room, ks[0], 3.5, 2.5, 0.0, 0.0);
        lead(&mut room, ks[0], 4, 0, &format!("join rule {rule}"));
        let j = room.join("Joiner", None, Some(1), Some("g:j".into()), false).expect("joined");
        step_keys(&mut room, &[]);
        let ji = room.idx(j).unwrap();
        let at = if room.players[ji].h >= 0 { xy(&room, ji) } else { (f64::NAN, f64::NAN) };
        eprintln!("j3mode join rule {rule}: joiner team {} alive {} at ({:.4}, {:.4})", room.players[ji].team, room.players[ji].alive, at.0, at.1);
        (finish("join", rule, &map, &b, &mut room, ks[0]), at)
    };
    let ((on, a1), (off, a0)) = (run(1), run(0));
    assert!(a1.0.to_bits() == a0.0.to_bits() && a1.1.to_bits() == a0.1.to_bits(), "join: the joiner placed as in the control ({a1:?} {a0:?})");
    judge("join", &on, &off, 0.01);
}

/// a team mechanic, the shuffle (teammech.rs shuffle_tick, shuffle; the writer list's teammech 1): red's three balls,
/// P0 in the air when it comes (not slingable: it stays), the other two swap
#[test]
fn j3mode_team_shuffle() {
    let map = box_map(&[]);
    let run = |rule: u32| {
        let (mut room, b, ks) = live(&map, &[1, 1, 1, 2], rule, json!({ "shuffle": 1 }));
        for (n, &k) in ks.iter().enumerate() {
            place(&mut room, k, 4.5 + 5.0 * n as f64, 7.5, 0.0, 0.0);
        }
        let mut n = 0;
        while room.tm.shuffle_at == 0 && n < 4000 {
            step_keys(&mut room, &[]);
            n += 1;
        }
        let at = room.tm.shuffle_at;
        assert!(at != 0, "a shuffle warned");
        while room.tick + 5 < at {
            step_keys(&mut room, &[]);
        }
        let before: Vec<(f64, f64)> = ks.iter().map(|&k| xy(&room, k)).collect();
        lead(&mut room, ks[0], 4, 0, &format!("shuffle rule {rule}"));
        step_keys(&mut room, &[]);
        assert_eq!(room.tm.shuffle_at, 0, "shuffle rule {rule}: it came");
        let moved: Vec<bool> = ks.iter().zip(&before).map(|(&k, b)| { let a = xy(&room, k); (a.0 - b.0).abs() + (a.1 - b.1).abs() > 2.0 }).collect();
        eprintln!("j3mode shuffle rule {rule}: moved {moved:?}");
        (finish("shuffle", rule, &map, &b, &mut room, ks[0]), moved)
    };
    let ((on, m1), (off, m0)) = (run(1), run(0));
    assert_eq!(m1, m0, "shuffle: who moved, as the control");
    assert!(m1[1] && m1[2] && !m1[0], "shuffle: the two on the floor swapped, the flyer stayed");
    judge("shuffle", &on, &off, 0.01);
}
