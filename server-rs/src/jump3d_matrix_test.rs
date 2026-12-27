use super::ball_stand_test::place;
use super::predict::Pred;
use super::predict_j3_test::j3_map;
use super::j3_page_test::{floor_row, page_fix_aj};
use super::{base, Room, PHASE_PLAYING};
use crate::sim::KEY_RIGHT;
use serde_json::{json, Value};
use std::collections::HashMap;

const KEY_JUMP: u32 = 128;
/// the snapshot's tick (rows[K]: after K steps)
const K: usize = 40;
const SPAN: usize = 60;
type Row = [u64; 9];

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum St {
    NoEng,
    Floor,
    Rising,
    Apex,
    Falling,
    Landing,
    Parked,
    AirJumped,
    Dead,
}
const PAGE: [St; 9] = [St::NoEng, St::Floor, St::Rising, St::Apex, St::Falling, St::Landing, St::Parked, St::AirJumped, St::Dead];
const SERVER: [St; 8] = [St::Floor, St::Rising, St::Apex, St::Falling, St::Landing, St::Parked, St::AirJumped, St::Dead];
const TIMING: [&str; 6] = ["same", "old1", "old5", "old22", "twice", "older"];

fn row(room: &Room, h: i32) -> Row {
    let b = room.sim.body(h);
    let a = room.sim.ground.as_ref().and_then(|g| g.air.get(&h).copied()).unwrap_or_default();
    let r = [b.px, b.py, b.angle, b.vx, b.vy, b.w, a.z, a.vz].map(f64::to_bits);
    [r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], b.active as u64]
}
type Ex = (u8, bool, f64, bool);
fn ex(room: &Room, i: usize) -> Ex {
    let h = room.players[i].h;
    let a = room.sim.ground.as_ref().and_then(|g| g.air.get(&h).copied()).unwrap_or_default();
    (a.sf, a.up, room.sim.bodies[h as usize].damping, room.players[i].pw.jump_key)
}
fn pbase(rule: u32) -> Value {
    base::game(&json!({ "map": j3_map(), "isPrivate": true, "settings": { "bots": false, "rules": { "jump3d": rule } } }))
}
fn dist(a: &Row, b: &Row) -> f64 {
    let (a, b) = (a.map(f64::from_bits), b.map(f64::from_bits));
    ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)).sqrt()
}

/// the flight's shape with the rule on, from a jump at step 0: (rows to the apex, rows to the landing)
struct Cal {
    apex: usize,
    land: usize,
}
/// a state's script for the ball under test: its keys at step t, and the room's own act at the end of step t
/// (release: a pop's way out of the air with the ball kept; pop: a real pop)
#[derive(Clone, Copy, PartialEq)]
enum Act {
    None,
    Release,
    Pop,
}
fn script(st: St, c: &Cal) -> (Vec<u32>, Vec<Act>) {
    let n = K + SPAN + 2;
    let mut keys = vec![KEY_RIGHT; n];
    let mut act = vec![Act::None; n];
    let jump_at = |keys: &mut Vec<u32>, t: usize| {
        keys[t] |= KEY_JUMP;
        keys[t + 1] |= KEY_JUMP;
    };
    match st {
        St::NoEng | St::Floor => {}
        St::Rising => jump_at(&mut keys, K - 4),
        St::Apex => jump_at(&mut keys, K - c.apex),
        St::Falling => jump_at(&mut keys, K + 4 - c.land),
        St::Landing => jump_at(&mut keys, K - c.land),
        St::Parked => {
            jump_at(&mut keys, K - 6);
            act[K - 1] = Act::Release;
        }
        St::AirJumped => {
            jump_at(&mut keys, K - 14);
            jump_at(&mut keys, K - 8);
        }
        St::Dead => {
            jump_at(&mut keys, K - 6);
            act[K - 3] = Act::Pop;
        }
    }
    (keys, act)
}

struct Srv {
    t0: u32,
    ids: [u8; 2],
    rows: Vec<[Row; 2]>,
    ex: Vec<[Ex; 2]>,
    keys: Vec<[u32; 2]>,
    fly: Vec<bool>,
    /// what the snapshot's air jumps block tells the page of each ball (j3aj)
    aj: Vec<[Option<u8>; 2]>,
    /// the rule flipped at the start of this step to this value (the "flip" timings)
    flip: Option<(usize, u32)>,
}
/// the server: two balls at (2.5, 4.5) and (2.5, 10.5), both holding Right; ball `who` plays `keys`/`act`
fn serve(rule: u32, who: usize, keys: &[u32], act: &[Act]) -> Srv {
    serve_at(rule, who, keys, act, None, 2.5)
}
/// serve with the rule flipped at the start of step `flip`, ball `who` starting at x `x0`
fn serve_at(rule: u32, who: usize, keys: &[u32], act: &[Act], flip: Option<usize>, x0: f64) -> Srv {
    let map = j3_map();
    let mut b = pbase(rule);
    b["players"] = json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 1 }]);
    let mut room = Room::from_map(&map, &b, &[1, 1]).expect("map engine");
    room.is_private = true;
    room.settings["rules"] = json!({ "jump3d": rule });
    room.start_countdown();
    room.phase_ends = room.tick + 1;
    for _ in 0..3000 {
        if room.phase == PHASE_PLAYING {
            break;
        }
        room.step();
    }
    room.step();
    let hs0 = [room.players[0].h, room.players[1].h];
    assert!(hs0[0] >= 0 && hs0[1] >= 0, "both balls made: {hs0:?}");
    place(&mut room, 0, if who == 0 { x0 } else { 2.5 }, 4.5, 0.0, 0.0);
    place(&mut room, 1, if who == 1 { x0 } else { 2.5 }, 10.5, 0.0, 0.0);
    let hs = [room.players[0].h, room.players[1].h];
    assert!(hs[0] >= 0 && hs[1] >= 0, "both balls made: {hs:?}");
    let snap = |room: &Room| [row(room, hs[0]), row(room, hs[1])];
    let mut s = Srv { t0: room.tick, ids: [room.players[0].id, room.players[1].id], rows: vec![snap(&room)], ex: vec![[ex(&room, 0), ex(&room, 1)]], keys: vec![], fly: vec![false], aj: vec![[room.j3_aj_told(0), room.j3_aj_told(1)]], flip: flip.map(|f| (f, 1 - rule)) };
    for t in 0..keys.len() {
        if flip == Some(t) {
            room.settings["rules"]["jump3d"] = json!(1 - rule);
        }
        let mut k = [KEY_RIGHT; 2];
        k[who] = keys[t];
        room.players[0].keys = k[0];
        room.players[1].keys = k[1];
        room.step();
        match act[t] {
            Act::Release => room.j3_release(hs[who]),
            Act::Pop => room.pop(who, None, "spike", None),
            Act::None => {}
        }
        s.keys.push(k);
        s.rows.push(snap(&room));
        s.ex.push([ex(&room, 0), ex(&room, 1)]);
        s.fly.push(room.flying(who));
        s.aj.push([room.j3_aj_told(0), room.j3_aj_told(1)]);
        aj_block_check(&mut room);
    }
    s
}

/// spec j3aj invariants 3 and 4 on the body the room sends: no air jumps block unless the 3D rule plays and a snapshot
/// ball is in an engine flight; then exactly one, listing the balls with BF_AIR whose flight has used its air jump
fn aj_block_check(room: &mut Room) {
    room.snapshot_body();
    let s = crate::snapdec::decode(&room.body).expect("a snapshot");
    let n = s.tags.iter().filter(|t| t.0 == crate::snapdec::SNAP_AJ_MARK).count();
    let fl: Vec<usize> = (0..room.players.len()).filter(|&i| room.in_snapshot(i) && room.j3_air(i)).collect();
    let on = room.eng.as_ref().is_some_and(|e| e.rule);
    assert_eq!(n, (on && !fl.is_empty()) as usize, "tick {}: air jumps blocks", room.tick);
    if n == 1 {
        let t = s.tags.iter().find(|t| t.0 == crate::snapdec::SNAP_AJ_MARK).unwrap();
        let mut got = room.body[t.1..t.1 + t.2].to_vec();
        got.sort_unstable();
        let mut want: Vec<u8> = (0..room.players.len())
            .filter(|&i| room.in_snapshot(i) && room.players[i].alive && room.flying(i) && room.eng.as_ref().unwrap().airborne(room.players[i].h).is_some_and(|a| a.air_jumps_used == 1))
            .map(|i| room.players[i].id)
            .collect();
        want.sort_unstable();
        assert_eq!(got, want, "tick {}: ids listed", room.tick);
    }
}
fn calibrate() -> Cal {
    let n = 80;
    let mut keys = vec![KEY_RIGHT; n];
    keys[0] |= KEY_JUMP;
    keys[1] |= KEY_JUMP;
    let s = serve(1, 0, &keys, &vec![Act::None; n]);
    let vz = |k: usize| f64::from_bits(s.rows[k][0][7]);
    let apex = (2..n).find(|&k| s.fly[k] && vz(k) <= 0.0).expect("an apex");
    let land = (2..n).find(|&k| s.fly[k - 1] && !s.fly[k]).expect("a landing");
    eprintln!("matrix calibration (rule on): flying from row {:?}, apex row {apex}, landing row {land}", s.fly.iter().position(|&f| f));
    Cal { apex, land }
}

/// the page's snapshot of server row k for both balls, corrected as the page corrects (j3_page_test.rs page_fix)
fn correct(p: &mut Pred, s: &Srv, k: usize) {
    // (a page told of the flip has, with row k, the rule that played its tick: step k - 1's)
    if let Some((f, nr)) = s.flip {
        p.jump3d((k >= f + 1) == (nr == 1));
    }
    for i in 0..2 {
        let w = s.rows[k][i].map(f64::from_bits);
        let (sf, up, d, jk) = s.ex[k][i];
        let a = if w[6] > 0.0 || up { (w[6], w[7], sf, up, d, jk) } else { floor_row(d, jk) };
        page_fix_aj(p, s.ids[i], s.rows[k][i][8] != 0, [w[0], w[1], w[2], w[3], w[4], w[5]], a, s.aj[k][i]);
    }
}
fn open(rule: u32, s: &Srv, k: usize) -> Pred {
    let mut p = Pred::open(&j3_map(), &pbase(rule));
    p.jump3d(rule == 1);
    p.ball(s.ids[0], 1);
    p.ball(s.ids[1], 1);
    for i in 0..2 {
        let w = s.rows[k][i].map(f64::from_bits);
        p.set(s.ids[i], true, w[0], w[1], w[2], w[3], w[4], w[5]);
    }
    if k > 0 {
        correct(&mut p, s, k);
    }
    p
}
fn step(p: &mut Pred, s: &Srv, t: usize, k: [u32; 2]) {
    // (a page told of the flip plays each tick with the rule that tick had, as the server)
    if let Some((f, nr)) = s.flip {
        p.jump3d((t >= f) == (nr == 1));
    }
    p.keys(s.ids[0], k[0], 0);
    p.keys(s.ids[1], k[1], 0);
    p.step(s.t0 + 1 + t as u32, PHASE_PLAYING);
}

/// one cell: (first row differing (the ball under test or the other), how far apart there, rows compared)
fn cell(rule: u32, who: usize, ps: St, page: &(Vec<u32>, Vec<Act>), s: &Srv, timing: &str) -> (Option<usize>, f64, Option<usize>) {
    // (corrections: (the page's tick when it arrives, the server row it carries))
    let plan: Vec<(usize, usize)> = match timing {
        "same" => vec![(K, K)],
        "old1" => vec![(K + 1, K)],
        "old5" => vec![(K + 5, K)],
        "old22" => vec![(K + 22, K)],
        "twice" => vec![(K + 5, K), (K + 8, K)],
        // (the rule flips at step K, the first tick the replay plays: the server's row K is the last of the old rule)
        "flipon" | "flipoff" => vec![(K + 5, K)],
        // (the air-jump cells: the server's row K at K, then its row K + 12 at K + 14)
        "confirm" => vec![(K, K), (K + 14, K + 12)],
        _ => vec![(K + 5, K + 3), (K + 8, K)],
    };
    let (mut p, mut n) = if ps == St::NoEng { (open(rule, s, K), K) } else { (open(rule, s, 0), 0) };
    let h = p.room.players[who].h;
    let mut newest: Option<usize> = (ps == St::NoEng).then_some(K);
    let other = p.room.players[1 - who].h;
    // (the page's rows after each step it took once told, by row: a later replay writes over an earlier one)
    let end = K + SPAN;
    let mut seen: Vec<Option<(Row, Row)>> = vec![None; end + 1];
    let mut from = K;
    let page_keys = |t: usize| {
        let mut k = [KEY_RIGHT; 2];
        k[who] = page.0[t];
        k
    };
    let mut told = ps == St::NoEng;
    let go = |p: &mut Pred, t: usize, told: bool, seen: &mut Vec<Option<(Row, Row)>>| {
        step(p, s, t, if told { s.keys[t] } else { page_keys(t) });
        if told {
            seen[t + 1] = Some((row(&p.room, h), row(&p.room, other)));
        }
    };
    for &(at, k) in &plan {
        while n < at {
            go(&mut p, n, told, &mut seen);
            if !told {
                match page.1[n] {
                    Act::Release => p.room.j3_release(h),
                    // (the page hears of a pop as its ball switched off where it is)
                    Act::Pop => {
                        let w = row(&p.room, h).map(f64::from_bits);
                        p.set(s.ids[who], false, w[0], w[1], w[2], w[3], w[4], w[5]);
                    }
                    Act::None => {}
                }
            }
            n += 1;
        }
        // (client.ts: a snapshot older than the newest is dropped; one arriving twice is applied twice here, the
        // stronger case than the page's drop)
        if newest.is_some_and(|x| k < x) {
            continue;
        }
        newest = Some(k);
        told = true;
        correct(&mut p, s, k);
        for t in k..n {
            go(&mut p, t, true, &mut seen);
        }
        from = k;
    }
    while n < end {
        go(&mut p, n, true, &mut seen);
        n += 1;
    }
    let (mut first, mut far, mut last) = (None, 0.0, None);
    // (rows from the first correction's: a later one writes over the rows it replays)
    let from = if timing == "confirm" { K } else { from };
    for t in from + 1..=end {
        let (a, b) = seen[t].expect("a row");
        if a != s.rows[t][who] || b != s.rows[t][1 - who] {
            if first.is_none() {
                if std::env::var_os("TB_MX_DUMP").is_some() && ps == St::NoEng && timing.starts_with("flip") {
                    eprintln!("mxdump {timing} who {who} row {t}\n  page {:?}\n  srv  {:?}\n  page row {t}-1 {:?}\n  srv row {t}-1 {:?} fly {}", a.map(f64::from_bits), s.rows[t][who].map(f64::from_bits), seen[t - 1].map(|x| x.0.map(f64::from_bits)), s.rows[t - 1][who].map(f64::from_bits), s.fly[t - 1]);
                }
                first = Some(t);
                far = dist(&a, &s.rows[t][who]).max(dist(&b, &s.rows[t][1 - who]));
            }
            last = Some(t);
        }
    }
    (first, far, last)
}

#[test]
fn jump3d_matrix_page_state_by_server_state() {
    let c = calibrate();
    let mut srv: HashMap<(u32, usize, St), Srv> = HashMap::new();
    for rule in [1u32, 0] {
        for who in 0..2 {
            for st in SERVER {
                let (k, a) = script(st, &c);
                srv.insert((rule, who, st), serve(rule, who, &k, &a));
                // (2: off, on from K; 3: on, off from K)
                srv.insert((3 - rule, who, st), serve_at(1 - rule, who, &k, &a, Some(K), 2.5));
            }
        }
    }
    let (mut run, mut bad, mut ctl_bad) = (0, vec![], 0);
    for who in 0..2 {
        for ps in PAGE {
            let pg = script(ps, &c);
            for ss in SERVER {
                for timing in TIMING.iter().chain(&["flipon", "flipoff"]) {
                    // (the flip timings: the server and page start with the rule the other way and flip at K; the
                    // control is the rule off throughout with the same correction)
                    let (r0, sk) = match *timing { "flipon" => (0, 2), "flipoff" => (1, 3), _ => (1, 1) };
                    let on = cell(r0, who, ps, &pg, &srv[&(sk, who, ss)], timing);
                    let off = cell(0, who, ps, &pg, &srv[&(0, who, ss)], if sk == 1 { timing } else { "old5" });
                    run += 1;
                    if off.0.is_some() {
                        ctl_bad += 1;
                    }
                    let ok = on.0.is_none() || off.0.is_some_and(|o| on.0.unwrap() >= o);
                    if !ok {
                        bad.push(format!("{} page {:?} server {:?} {timing}: rule on first differing row {:?} ({:.5} tiles), control {:?}", if who == 0 { "own" } else { "other" }, ps, ss, on.0, on.1, off.0));
                    }
                }
            }
        }
    }
    eprintln!("matrix: {run} cells (each with its rule-off control), {} failing, {ctl_bad} controls differing from their server", bad.len());
    for b in &bad {
        eprintln!("matrix FAIL {b}");
    }
    assert!(bad.is_empty(), "{} of {run} cells fail", bad.len());
}

/// the air jump is not on the wire: a flight the page never saw (its ball on the floor at the correction, the server's in
/// the air) gets it from Engine::enter. The server: a jump at K - 12, an air jump at K - 10 (near the take-off height),
/// K - 6 or K - 2, or none; then a press at K + 3 that the server grants only when the air jump is unused. The page
/// corrected at K with the server's row K, then at K + 14 with its row K + 12. Counts, for own and another's ball, the
/// cells whose page differs from the server after K, with the energy guess and with the conservative side (taken as
/// used), and the rows they differ for
#[test]
fn jump3d_matrix_air_jump() {
    let mut out = vec![];
    for guess in [true, false] {
        crate::engine::CONSERVATIVE.with(|g| g.set(!guess));
        let (mut wrong, mut cells, mut worst) = (0, 0, 0usize);
        for who in 0..2 {
            for aj in [None, Some(10usize), Some(6), Some(2)] {
                let n = K + SPAN + 2;
                let mut keys = vec![KEY_RIGHT; n];
                for t in [K - 12, K - 11, K + 3] {
                    keys[t] |= KEY_JUMP;
                }
                if let Some(a) = aj {
                    keys[K - a] |= KEY_JUMP;
                }
                let s = serve(1, who, &keys, &vec![Act::None; n]);
                assert!(s.fly[K] && s.fly[K + 3], "in the air from before K to the press");
                let page = script(St::Floor, &Cal { apex: 0, land: 0 });
                let r = cell(1, who, St::Floor, &page, &s, "confirm");
                cells += 1;
                if let Some(f) = r.0 {
                    wrong += 1;
                    worst = worst.max(r.2.unwrap() + 1 - f);
                }
                eprintln!("matrix aj guess {guess} {} air jump {:?}: first differing {:?} ({:.5} tiles), last {:?}", if who == 0 { "own" } else { "other" }, aj.map(|a| K - a), r.0, r.1, r.2);
            }
        }
        eprintln!("matrix aj guess {guess}: {cells} cells, {wrong} with the page off the server, worst {worst} rows");
        out.push((guess, wrong));
    }
    crate::engine::CONSERVATIVE.with(|g| g.set(false));
    assert_eq!(out[0], (true, 0), "the energy guess (the page's) wrong in a cell");
    assert_eq!(out[1], (false, 0), "with the air jumps block the conservative side is right too");
    eprintln!("matrix aj summary {out:?}");
}

#[test]
fn jump3d_matrix_air_jump_edge() {
    assert_eq!(edge_cells(false), (0, 0), "cells wrong with the air jumps block (guess side, conservative side)");
}
/// the control: an old server (no block): the guess wrong in 24 cells (worker 24's measurement, box 1)
#[test]
fn jump3d_matrix_air_jump_edge_old_server() {
    let (g, _) = edge_cells(true);
    assert_eq!(g, 24, "the old server's guess wrong in 24 cells");
}
fn edge_cells(old: bool) -> (usize, usize) {
    super::j3_page_test::OLD_SERVER.with(|o| o.set(old));
    let n = K + SPAN + 2;
    // (a start whose roll leaves the edge at K - 4 or a little earlier)
    let (x0, leave) = (0..60)
        .map(|i| 19.9 - 0.1 * i as f64)
        .find_map(|x| {
            let s = serve_at(1, 0, &vec![KEY_RIGHT; n], &vec![Act::None; n], None, x);
            let l = s.fly.iter().position(|&f| f)?;
            (l <= K - 4).then_some((x, l))
        })
        .expect("a start that leaves the edge before K - 4");
    eprintln!("edge: start x {x0:.1}, first row in the air {leave}");
    let mut rows = vec![];
    for guess in [true, false] {
        crate::engine::CONSERVATIVE.with(|g| g.set(!guess));
        for who in 0..2 {
            for aj in [None, Some(1usize), Some(2)] {
                let mut keys = vec![KEY_RIGHT; n];
                if let Some(a) = aj {
                    // (the step whose input is the press: the leave's row is after step leave - 1)
                    keys[leave - 1 + a] |= KEY_JUMP;
                }
                keys[K + 3] |= KEY_JUMP;
                let s = serve_at(1, who, &keys, &vec![Act::None; n], None, x0);
                let vz = |k: usize| f64::from_bits(s.rows[k][who][7]);
                let srv_up = s.fly[K + 4] && vz(K + 4) > vz(K + 3);
                // (own "late": the page's own ball held back 4 ticks (a bump it mispredicted), so its press 1 or 2
                // ticks after the server's edge leave is a ground jump on the page)
                let mut late = keys.clone();
                for k in late.iter_mut().take(4) {
                    *k &= !KEY_RIGHT;
                }
                let pages: Vec<(&str, Vec<u32>)> = if who == 0 { vec![("own", keys.clone()), ("late", late)] } else { vec![("rolls", vec![KEY_RIGHT; n]), ("still", vec![0; n])] };
                for (pn, pk) in &pages {
                    for timing in ["same", "old1", "old5", "old22"] {
                        let r = cell(1, who, St::Floor, &(pk.clone(), vec![Act::None; n]), &s, timing);
                        eprintln!(
                            "edge guess {guess} {} page {pn} air jump {:?} {timing}: server in the air at K {} climbs at K+4 {srv_up}; first differing {:?} ({:.5} tiles), last {:?}",
                            if who == 0 { "own" } else { "other" }, aj, s.fly[K], r.0, r.1, r.2
                        );
                        rows.push((guess, who, aj, *pn, timing, r.0, r.2));
                    }
                }
            }
        }
    }
    crate::engine::CONSERVATIVE.with(|g| g.set(false));
    let wrong = |g: bool| rows.iter().filter(|r| r.0 == g && r.5.is_some()).count();
    eprintln!("edge summary (old server {old}): {} cells a side; guess wrong {}, conservative wrong {}", rows.len() / 2, wrong(true), wrong(false));
    super::j3_page_test::OLD_SERVER.with(|o| o.set(false));
    (wrong(true), wrong(false))
}
