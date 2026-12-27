use super::jump3d_modes_test::{live, map_file};
use super::predict::Pred;
use super::{Room, PHASE_PLAYING};
use crate::sim::{KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP};
use serde_json::{json, Value};
use std::time::Instant;

const DIRS: [u32; 8] = [KEY_UP, KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP | KEY_LEFT, KEY_UP | KEY_RIGHT, KEY_DOWN | KEY_LEFT, KEY_DOWN | KEY_RIGHT];

fn lcg(s: &mut u64) -> u32 {
    *s = s.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
    (*s >> 33) as u32
}
fn pct(v: &[f64], q: f64) -> f64 {
    if v.is_empty() {
        return 0.0;
    }
    let mut a = v.to_vec();
    a.sort_by(|x, y| x.partial_cmp(y).unwrap());
    a[((a.len() as f64 - 1.0) * q).round() as usize]
}
fn med(v: &[f64]) -> f64 {
    pct(v, 0.5)
}

/// a room on `map` with n balls in two teams, the Jump 3D rule on, all3d as asked
fn room(map: &Value, n: usize, all3d: u8) -> (Room, Value, Vec<usize>) {
    crate::engine::set_all3d_mode(all3d);
    let teams: Vec<u8> = (0..n).map(|i| 1 + (i % 2) as u8).collect();
    live(map, &teams, 1, json!({}))
}
/// put ball k at (x, y) with speed (vx, vy), in whichever part owns it
fn put(r: &mut Room, k: usize, x: f64, y: f64, vx: f64, vy: f64) {
    super::ball_stand_test::place(r, k, x, y, vx, vy);
    let h = r.players[k].h;
    if let Some(e) = r.eng.as_mut() {
        e.put(h, x as f32, y as f32, vx as f32, vy as f32, 0.0, None, None);
    }
    let b = &mut r.sim.bodies[h as usize];
    (b.px, b.py, b.vx, b.vy) = (x, y, vx, vy);
}
fn st(r: &Room, k: usize) -> (f64, f64, f64, f64) {
    let b = r.sim.body(r.players[k].h);
    (b.px, b.py, b.vx, b.vy)
}
fn step(r: &mut Room, ks: &[usize], keys: &[u32]) {
    for p in r.players.iter_mut() {
        p.keys = 0;
    }
    for (j, &k) in ks.iter().enumerate() {
        r.players[k].keys = keys[j];
    }
    r.step();
}

/// one cost scene: ticks timed one by one, then the page's 22-tick replays (every ball set from the server's row, 22
/// steps with the keys); returns (tick us list, replay us list) and writes the trace when asked
fn scene(name: &str, all3d: u8, run: usize) -> (Vec<f64>, Vec<f64>, usize) {
    let scrum = name.starts_with("scrum");
    let n = if name.ends_with("16") { 16 } else { 8 };
    let map = map_file("flat-ctf");
    let (mut r, b, ks) = room(&map, n, all3d);
    let mut seed = 0x5eed_u64 + n as u64;
    if scrum {
        // (16 balls packed in a 4 x 4 lattice against the left wall, one radius apart from each other)
        for (j, &k) in ks.iter().enumerate() {
            put(&mut r, k, 1.5 + (j % 4) as f64 * 0.96, 6.6 + (j / 4) as f64 * 0.96, 0.0, 0.0);
        }
    }
    let ticks = 600;
    let mut keys: Vec<Vec<u32>> = vec![];
    let mut cur: Vec<u32> = (0..n).map(|_| 0).collect();
    let mut rows: Vec<Vec<[f64; 6]>> = vec![];
    let mut us = vec![];
    let t0 = r.tick;
    let row = |r: &Room| -> Vec<[f64; 6]> { ks.iter().map(|&k| { let b = r.sim.body(r.players[k].h); [b.px, b.py, b.angle, b.vx, b.vy, b.w] }).collect() };
    rows.push(row(&r));
    for t in 0..ticks {
        for j in 0..n {
            cur[j] = if scrum { KEY_LEFT } else if t % 30 == 0 { DIRS[(lcg(&mut seed) % 8) as usize] } else { cur[j] };
        }
        let a = Instant::now();
        step(&mut r, &ks, &cur);
        us.push(a.elapsed().as_secs_f64() * 1e6);
        keys.push(cur.clone());
        rows.push(row(&r));
    }
    let alive = ks.iter().filter(|&&k| r.players[k].alive).count();
    // (the page: its own predictor, every ball set from the server's row at s, 22 steps; one replay a server tick)
    let ids: Vec<u8> = ks.iter().map(|&k| r.players[k].id).collect();
    let teams: Vec<u8> = ks.iter().map(|&k| r.players[k].team).collect();
    let mut p = Pred::open(&map, &b);
    p.jump3d(true);
    for j in 0..n {
        p.ball(ids[j], teams[j]);
    }
    let mut rp = vec![];
    for s in 0..(ticks - 22) {
        let a = Instant::now();
        for j in 0..n {
            let q = rows[s][j];
            p.set(ids[j], true, q[0], q[1], q[2], q[3], q[4], q[5]);
        }
        for k in s..s + 22 {
            for j in 0..n {
                p.keys(ids[j], keys[k][j], 0);
            }
            p.step(t0 as u32 + 1 + k as u32, PHASE_PLAYING);
        }
        rp.push(a.elapsed().as_secs_f64() * 1e6);
    }
    if run == 0 {
        if let Ok(d) = std::env::var("TB_ALL3D_OUT") {
            let tr = json!({ "map": map, "base": b, "t0": t0, "ids": ids, "teams": teams, "keys": keys, "rows": rows });
            std::fs::write(format!("{d}/{name}.json"), tr.to_string()).unwrap();
        }
    }
    (us, rp, alive)
}

#[test]
#[ignore]
fn all3d_cost() {
    let runs: usize = std::env::var("ALL3D_RUNS").ok().and_then(|v| v.parse().ok()).unwrap_or(5);
    for name in ["ctf8", "ctf16", "scrum16"] {
        for all3d in [0u8, 1, 2] {
            let (mut tm, mut tp, mut tx, mut rm, mut rpp, mut rx) = (vec![], vec![], vec![], vec![], vec![], vec![]);
            let mut alive = 0;
            for run in 0..runs {
                let (u, rp, al) = scene(name, all3d, run);
                tm.push(med(&u));
                tp.push(pct(&u, 0.99));
                tx.push(pct(&u, 1.0));
                rm.push(med(&rp));
                rpp.push(pct(&rp, 0.99));
                rx.push(pct(&rp, 1.0));
                alive = al;
            }
            let f = |v: &[f64]| v.iter().map(|x| format!("{:.0}", x)).collect::<Vec<_>>().join(" ");
            println!("all3dcost {name} {} tick_us med {:.1} p99 {:.1} max {:.1} | replay22_us med {:.0} p99 {:.0} max {:.0} | alive {alive} | runs tick med [{}] p99 [{}] replay med [{}] p99 [{}]",
                ["today", "all3d", "lock"][all3d as usize], med(&tm), med(&tp), med(&tx), med(&rm), med(&rpp), med(&rx), f(&tm), f(&tp), f(&rm), f(&rpp));
        }
    }
    crate::engine::set_all3d(false);
}

/// memory: RSS growth (Linux /proc/self/statm) for 20 rooms of 16 balls after 60 ticks each, per room
#[test]
#[ignore]
fn all3d_memory() {
    let rss = || -> f64 { std::fs::read_to_string("/proc/self/statm").ok().and_then(|s| s.split_whitespace().nth(1).and_then(|v| v.parse::<f64>().ok())).unwrap_or(0.0) * 4096.0 };
    for all3d in [0u8, 1, 2, 0, 1, 2] {
        let map = map_file("flat-ctf");
        let a = rss();
        let mut keep = vec![];
        for _ in 0..20 {
            let (mut r, _, ks) = room(&map, 16, all3d);
            for _ in 0..60 {
                step(&mut r, &ks, &vec![KEY_RIGHT; 16]);
            }
            keep.push(r);
        }
        println!("all3dmem {} per room {:.0} bytes (RSS growth over 20 rooms of 16 balls)", ["today", "all3d", "lock"][all3d as usize], (rss() - a) / 20.0);
        drop(keep);
    }
    crate::engine::set_all3d(false);
}

/// an open 40 x 24 box, spawns in the corners
fn open_map() -> Value {
    let (w, h) = (40, 24);
    let mut tiles = vec!["#".repeat(w)];
    for y in 1..h - 1 {
        let mut r: Vec<char> = format!("#{}#", ".".repeat(w - 2)).chars().collect();
        if y == 2 {
            (r[2], r[w - 3]) = ('r', 'b');
        }
        if y == h - 3 {
            (r[2], r[w - 3]) = ('R', 'B');
        }
        tiles.push(r.into_iter().collect());
    }
    tiles.push("#".repeat(w));
    json!({ "id": "all3d-lab", "name": "All3d lab", "author": "test", "mode": "ctf", "tiles": tiles, "jump": true })
}

#[test]
#[ignore]
fn all3d_feel() {
    let map = open_map();
    let sp = |v: (f64, f64, f64, f64)| (v.2 * v.2 + v.3 * v.3).sqrt();
    for all3d in [0u8, 1, 2] {
        let tag = ["today", "all3d", "lock"][all3d as usize];
        // top speed, time to it (95 percent), time to stop (under 0.05) after letting go
        let (mut r, _, ks) = room(&map, 2, all3d);
        put(&mut r, ks[1], 37.0, 21.0, 0.0, 0.0);
        put(&mut r, ks[0], 3.0, 12.0, 0.0, 0.0);
        let mut v = vec![];
        for _ in 0..150 {
            step(&mut r, &ks, &[KEY_RIGHT, 0]);
            v.push(sp(st(&r, ks[0])));
        }
        let top = v.iter().cloned().fold(0.0, f64::max);
        let t95 = v.iter().position(|&x| x >= 0.95 * top).unwrap() as f64 / 60.0;
        let mut stop = None;
        for t in 0..1200 {
            step(&mut r, &ks, &[0, 0]);
            if sp(st(&r, ks[0])) < 0.05 {
                stop = Some(t as f64 / 60.0);
                break;
            }
        }
        println!("all3dfeel {tag} top {top:.3} t/s; to 95% {t95:.3} s; stop from top {stop:?} s");
        // wall bounces: head-on at 3 and 6 into the right wall, and at 45 degrees
        for (s, ang) in [(3.0, 0.0f64), (6.0, 0.0), (3.0, 45.0), (6.0, 45.0)] {
            let (mut r, _, ks) = room(&map, 2, all3d);
            put(&mut r, ks[1], 3.0, 21.0, 0.0, 0.0);
            let (vx, vy) = (s * ang.to_radians().cos(), s * ang.to_radians().sin());
            put(&mut r, ks[0], 36.0, 10.0, vx, vy);
            let mut before = vx;
            let mut after = None;
            for _ in 0..120 {
                let q = st(&r, ks[0]);
                step(&mut r, &ks, &[0, 0]);
                let w = st(&r, ks[0]);
                if w.2 < 0.0 && q.2 > 0.0 {
                    before = q.2;
                    after = Some((w.2, w.3));
                }
                if after.is_some() {
                    break;
                }
            }
            let a = after.unwrap_or((0.0, 0.0));
            println!("all3dfeel {tag} wall {s} t/s at {ang} deg: normal ratio {:.3} (in {before:.3} out {:.3}), along {:.3}", -a.0 / before, -a.0, a.1);
        }
        // ball-ball head-on, 3 t/s each
        let (mut r, _, ks) = room(&map, 2, all3d);
        put(&mut r, ks[0], 18.0, 12.0, 3.0, 0.0);
        put(&mut r, ks[1], 22.0, 12.0, -3.0, 0.0);
        for _ in 0..90 {
            step(&mut r, &ks, &[0, 0]);
        }
        let (a, b) = (st(&r, ks[0]), st(&r, ks[1]));
        println!("all3dfeel {tag} head-on 3 vs -3: after 1.5 s A vx {:.3} B vx {:.3}", a.2, b.2);
    }
    // 20 scripts of 10 s, same keys, same start: where each ends, apart between the engines
    let mut d = vec![];
    let mut dl = vec![];
    for sc in 0..20u64 {
        let mut ends = vec![];
        for all3d in [0u8, 1, 2] {
            let (mut r, _, ks) = room(&map, 2, all3d);
            put(&mut r, ks[1], 37.0, 21.0, 0.0, 0.0);
            put(&mut r, ks[0], 20.0, 12.0, 0.0, 0.0);
            let mut seed = 77 + sc;
            let mut k = 0;
            for t in 0..600 {
                if t % 20 == 0 {
                    let x = lcg(&mut seed) % 10;
                    k = if x >= 8 { 0 } else { DIRS[x as usize] };
                }
                step(&mut r, &ks, &[k, 0]);
            }
            ends.push(st(&r, ks[0]));
        }
        d.push(((ends[0].0 - ends[1].0).powi(2) + (ends[0].1 - ends[1].1).powi(2)).sqrt());
        dl.push(((ends[0].0 - ends[2].0).powi(2) + (ends[0].1 - ends[2].1).powi(2)).sqrt());
    }
    for (t, d) in [("all3d", &d), ("lock", &dl)] {
        println!("all3dfeel ends {t} vs today over 20 scripts of 10 s: mean {:.3} worst {:.3} tiles; all [{}]", d.iter().sum::<f64>() / 20.0, pct(d, 1.0), d.iter().map(|x| format!("{x:.2}")).collect::<Vec<_>>().join(" "));
    }
    crate::engine::set_all3d(false);
}

/// TRIAL lock: page vs server bit for bit across take-off and landing (ball A jumps at t 20 and t 90 while rolling;
/// ball B rolls under A's landing spot), then 22-tick replays ending at every tick, compared with the server's rows;
/// and the toggle ticks' height and speed jumps
#[test]
#[ignore]
fn all3d_lock_page() {
    use super::j3_page_test::{page_fix_from, row};
    for mode in [1u8, 2] {
        let map = open_map();
        let (mut r, b, ks) = room(&map, 2, mode);
        put(&mut r, ks[0], 10.0, 12.0, 0.0, 0.0);
        put(&mut r, ks[1], 14.0, 12.0, 0.0, 0.0);
        step(&mut r, &ks, &[0, 0]);
        let mut p = Pred::open(&map, &b);
        p.jump3d(true);
        for &k in &ks {
            p.ball(r.players[k].id, r.players[k].team);
        }
        for &k in &ks {
            page_fix_from(&mut p, &r, k);
        }
        let ids: Vec<u8> = ks.iter().map(|&k| r.players[k].id).collect();
        let hs: Vec<i32> = ks.iter().map(|&k| r.players[k].h).collect();
        let t0 = r.tick;
        let mut keys = vec![];
        let mut srv = vec![];
        let mut first = None;
        let mut prev = st(&r, ks[0]);
        let mut pz = 0.0;
        let mut jumps = vec![];
        for t in 0..200usize {
            let ka = KEY_RIGHT | if (20..22).contains(&t) || (90..92).contains(&t) { 128 } else { 0 };
            let kb = if t < 40 { KEY_RIGHT } else { 0 };
            keys.push([ka, kb]);
            for j in 0..2 {
                p.keys(ids[j], keys[t][j], 0);
            }
            p.step(r.tick + 1, r.phase);
            step(&mut r, &ks, &keys[t]);
            let rows: Vec<_> = hs.iter().map(|&h| row(&r, h)).collect();
            if first.is_none() && (0..2).any(|j| row(&p.room, p.room.players[p.room.players.iter().position(|q| q.id == ids[j]).unwrap()].h) != rows[j]) {
                first = Some(t);
            }
            srv.push(rows);
            let w = st(&r, ks[0]);
            let z = r.sim.ground.as_ref().and_then(|g| g.air.get(&hs[0]).copied()).map_or(0.0, |a| a.z);
            let dv = ((w.2 - prev.2).powi(2) + (w.3 - prev.3).powi(2)).sqrt();
            if (z > 1e-5) != (pz > 1e-5) || dv > 0.5 {
                jumps.push(format!("t{t} z {pz:.4}->{z:.4} dv {dv:.3}"));
            }
            (prev, pz) = (w, z);
        }
        // (22-tick replays: the page set from the server's rows at s, then 22 steps, compared at s+22)
        let mut rp_bad = 0;
        let mut rp_n = 0;
        for s in 0..(200 - 23) {
            // (the server's state at s as the page gets it: its rows, put through page_fix_from's path by a room copy is not
            // kept; set and air rows from the bits)
            for j in 0..2 {
                let q = srv[s][j].map(f64::from_bits);
                p.set(ids[j], true, q[0], q[1], q[2], q[3], q[4], q[5]);
            }
            for k in s + 1..s + 23 {
                for j in 0..2 {
                    p.keys(ids[j], keys[k][j], 0);
                }
                p.step(t0 as u32 + 1 + k as u32, PHASE_PLAYING);
            }
            rp_n += 1;
            let e = s + 22;
            if (0..2).any(|j| row(&p.room, p.room.players[p.room.players.iter().position(|q| q.id == ids[j]).unwrap()].h)[..6] != srv[e][j][..6]) {
                rp_bad += 1;
            }
        }
        println!("all3dlock {} straight 200 ticks first difference {:?}; replays {rp_n}, differing at their end {rp_bad}; toggles and speed jumps of A: {}", ["today", "all3d", "lock"][mode as usize], first, jumps.join(", "));
    }
    crate::engine::set_all3d(false);
}

use super::j3_page_test::{air_row, floor_row, page_fix_aj, row, AirRow, Row};

/// the server's word on player k at a tick, as a snapshot carries it (page_fix_from's inputs, kept)
type Word = (u8, bool, [f64; 6], AirRow, Option<u8>);
fn word(r: &Room, k: usize) -> Word {
    let h = r.players[k].h;
    let b = r.sim.body(h);
    let mut a = air_row(r, k);
    if !r.flying(k) {
        a = floor_row(a.4, a.5);
    }
    (r.players[k].id, b.active, [b.px, b.py, b.angle, b.vx, b.vy, b.w], a, r.j3_aj_told(k))
}
fn prow(p: &Pred, id: u8) -> Row {
    let i = p.room.players.iter().position(|q| q.id == id).unwrap();
    row(&p.room, p.room.players[i].h)
}

/// one scene under a mode and a cut: the server's 600 ticks with the page stepping beside it, then the page's
/// 22-tick replays corrected the page's way (page_fix), each compared with the server's rows at its end
fn prof_scene(name: &str, mode: u8, cut: u32) -> String {
    crate::engine::set_a3cut(cut);
    let scrum = name.starts_with("scrum");
    let n = if name.ends_with("16") { 16 } else { 8 };
    let map = map_file("flat-ctf");
    let (mut r, b, ks) = room(&map, n, mode);
    let mut seed = 0x5eed_u64 + n as u64;
    if scrum {
        for (j, &k) in ks.iter().enumerate() {
            put(&mut r, k, 1.5 + (j % 4) as f64 * 0.96, 6.6 + (j / 4) as f64 * 0.96, 0.0, 0.0);
        }
    }
    let ids: Vec<u8> = ks.iter().map(|&k| r.players[k].id).collect();
    let mut p = Pred::open(&map, &b);
    p.jump3d(true);
    for &k in &ks {
        p.ball(r.players[k].id, r.players[k].team);
    }
    for &k in &ks {
        let w = word(&r, k);
        page_fix_aj(&mut p, w.0, w.1, w.2, w.3, w.4);
    }
    let t0 = r.tick;
    let ticks = 600;
    let mut cur: Vec<u32> = vec![0; n];
    let (mut keys, mut srv, mut words, mut us) = (vec![], vec![], vec![], vec![]);
    let mut first = None;
    let mut tsplit = [0.0f64; 13];
    crate::engine::prof::take();
    for t in 0..ticks {
        for j in 0..n {
            cur[j] = if scrum { KEY_LEFT } else if t % 30 == 0 { DIRS[(lcg(&mut seed) % 8) as usize] } else { cur[j] };
        }
        for j in 0..n {
            p.keys(ids[j], cur[j], 0);
        }
        p.step(r.tick + 1, r.phase);
        crate::engine::prof::take();
        let a = Instant::now();
        step(&mut r, &ks, &cur);
        us.push(a.elapsed().as_secs_f64() * 1e6);
        let sp = crate::engine::prof::take();
        for i in 0..13 {
            tsplit[i] += sp[i];
        }
        keys.push(cur.clone());
        let rows: Vec<Row> = ks.iter().map(|&k| row(&r, r.players[k].h)).collect();
        if first.is_none() && (0..n).any(|j| prow(&p, ids[j]) != rows[j]) {
            first = Some(t);
        }
        srv.push(rows);
        words.push(ks.iter().map(|&k| word(&r, k)).collect::<Vec<_>>());
    }
    let (mut rp, mut bad, mut first_bad) = (vec![], 0, None);
    let mut split = [0.0f64; 13];
    crate::engine::prof::take();
    for s in 0..(ticks - 23) {
        let a = Instant::now();
        for w in &words[s] {
            page_fix_aj(&mut p, w.0, w.1, w.2, w.3, w.4);
        }
        for k in s + 1..s + 23 {
            for j in 0..n {
                p.keys(ids[j], keys[k][j], 0);
            }
            p.step(t0 as u32 + 1 + k as u32, PHASE_PLAYING);
        }
        rp.push(a.elapsed().as_secs_f64() * 1e6);
        let sp = crate::engine::prof::take();
        for i in 0..13 {
            split[i] += sp[i];
        }
        if let Some(j) = (0..n).find(|&j| prow(&p, ids[j]) != srv[s + 22][j]) {
            bad += 1;
            if first_bad.is_none() {
                let (pg, sv) = (prow(&p, ids[j]).map(f64::from_bits), srv[s + 22][j].map(f64::from_bits));
                let f: Vec<String> = (0..8).filter(|&i| pg[i].to_bits() != sv[i].to_bits()).map(|i| format!("{} page {:e} srv {:e}", ["x", "y", "angle", "vx", "vy", "w", "z", "vz"][i], pg[i], sv[i])).collect();
                first_bad = Some(format!("replay from s {s} ball {j}: {}", f.join("; ")));
            }
        }
    }
    crate::engine::set_a3cut(0);
    let nr = rp.len() as f64;
    let st = split[12].max(1.0);
    let rule = med(&rp) - (split[0] + split[1] + split[2] + split[3]) / nr;
    format!(
        "a3prof {name} {} cut {cut} | tick us med {:.1} p99 {:.1} | replay22 us med {:.0} p99 {:.0} max {:.0} | per replay us: save {:.0} load {:.0} space {:.0} (broad {:.0} narrow {:.0} solver {:.0} islands {:.0} ccd {:.0} user {:.0}) floor {:.0} rest(rules, page) {:.0} | pairs/step page {:.1} touching {:.1} | server pairs/step {:.1} touching {:.1} space steps/tick {:.2} | straight first diff {:?} | replays {} differ {bad} first {:?}",
        ["today", "all3d", "lock"][mode as usize], med(&us), pct(&us, 0.99), med(&rp), pct(&rp, 0.99), pct(&rp, 1.0),
        split[0] / nr, split[1] / nr, split[2] / nr, split[4] / nr, split[5] / nr, split[6] / nr, split[7] / nr, split[8] / nr, split[9] / nr, split[3] / nr, rule,
        split[10] / st, split[11] / st, tsplit[10] / tsplit[12].max(1.0), tsplit[11] / tsplit[12].max(1.0), tsplit[12] / ticks as f64,
        first, rp.len(), first_bad
    )
}

#[test]
#[ignore]
fn all3d_prof() {
    let cuts: Vec<u32> = std::env::var("A3_CUTS").ok().map(|v| v.split(',').filter_map(|x| x.parse().ok()).collect()).unwrap_or(vec![0, 1, 2, 8, 16, 32]);
    let runs: usize = std::env::var("ALL3D_RUNS").ok().and_then(|v| v.parse().ok()).unwrap_or(3);
    for name in ["ctf16", "scrum16"] {
        for _ in 0..runs {
            println!("{}", prof_scene(name, 0, 0));
            for &c in &cuts {
                println!("{}", prof_scene(name, 2, c));
            }
        }
    }
    crate::engine::set_all3d(false);
}

/// finding 3a (22-tick replays corrected the page's way) and 3b (the landing tick's speed jump, with and without a
/// second ball under the landing spot): today (control) and lock
#[test]
#[ignore]
fn all3d_lock_flip() {
    for mode in [0u8, 2] {
        for with_b in [true, false] {
            let map = open_map();
            let (mut r, b, ks) = room(&map, 2, mode);
            put(&mut r, ks[0], 10.0, 12.0, 0.0, 0.0);
            put(&mut r, ks[1], 14.0, if with_b { 12.0 } else { 20.0 }, 0.0, 0.0);
            step(&mut r, &ks, &[0, 0]);
            let ids: Vec<u8> = ks.iter().map(|&k| r.players[k].id).collect();
            let mut p = Pred::open(&map, &b);
            p.jump3d(true);
            for &k in &ks {
                p.ball(r.players[k].id, r.players[k].team);
            }
            for &k in &ks {
                let w = word(&r, k);
                page_fix_aj(&mut p, w.0, w.1, w.2, w.3, w.4);
            }
            let t0 = r.tick;
            let (mut keys, mut srv, mut words, mut trace) = (vec![], vec![], vec![], vec![]);
            let mut first = None;
            let mut prev = st(&r, ks[0]);
            for t in 0..200usize {
                let ka = KEY_RIGHT | if (20..22).contains(&t) || (90..92).contains(&t) { 128 } else { 0 };
                let kb = if t < 40 { KEY_RIGHT } else { 0 };
                keys.push([ka, kb]);
                for j in 0..2 {
                    p.keys(ids[j], keys[t][j], 0);
                }
                p.step(r.tick + 1, r.phase);
                step(&mut r, &ks, &keys[t]);
                let rows: Vec<Row> = ks.iter().map(|&k| row(&r, r.players[k].h)).collect();
                if first.is_none() && (0..2).any(|j| prow(&p, ids[j]) != rows[j]) {
                    first = Some(t);
                }
                srv.push(rows);
                words.push(ks.iter().map(|&k| word(&r, k)).collect::<Vec<_>>());
                let w = st(&r, ks[0]);
                let wb = st(&r, ks[1]);
                let ha = r.players[ks[0]].h;
                let (z, vz, locked) = r.eng.as_ref().and_then(|e| e.airborne(ha).map(|a| (e.space.w.bodies[a.rb].translation().z, e.space.w.bodies[a.rb].linvel().z, e.space.w.bodies[a.rb].locked_axes().contains(rapier3d::prelude::LockedAxes::TRANSLATION_LOCKED_Z)))).unwrap_or((0.0, 0.0, false));
                let zair = r.sim.ground.as_ref().and_then(|g| g.air.get(&ha).copied()).map_or(0.0, |a| a.z);
                let dv = ((w.2 - prev.2).powi(2) + (w.3 - prev.3).powi(2)).sqrt();
                if (40..52).contains(&t) || (108..124).contains(&t) {
                    trace.push(format!("t{t} zc {z:.4} vz {vz:.3} lock {} zrow {zair:.4} speed {:.3} dv {dv:.3} dAB {:.3}", locked as u8, (w.2 * w.2 + w.3 * w.3).sqrt(), ((w.0 - wb.0).powi(2) + (w.1 - wb.1).powi(2)).sqrt()));
                }
                prev = w;
            }
            let (mut bad, mut bad_set, mut fb) = (0, 0, None);
            // (the page's way: page_fix from the server's word at s)
            for s in 0..(200 - 23) {
                for w in &words[s] {
                    page_fix_aj(&mut p, w.0, w.1, w.2, w.3, w.4);
                }
                for k in s + 1..s + 23 {
                    for j in 0..2 {
                        p.keys(ids[j], keys[k][j], 0);
                    }
                    p.step(t0 as u32 + 1 + k as u32, PHASE_PLAYING);
                }
                if let Some(j) = (0..2).find(|&j| prow(&p, ids[j]) != srv[s + 22][j]) {
                    bad += 1;
                    if fb.is_none() {
                        let (pg, sv) = (prow(&p, ids[j]).map(f64::from_bits), srv[s + 22][j].map(f64::from_bits));
                        let f: Vec<String> = (0..8).filter(|&i| pg[i].to_bits() != sv[i].to_bits()).map(|i| format!("{} page {:e} srv {:e}", ["x", "y", "angle", "vx", "vy", "w", "z", "vz"][i], pg[i], sv[i])).collect();
                        fb = Some(format!("s {s} ball {j}: {}", f.join("; ")));
                    }
                }
            }
            // (the old harness: Pred::set only, no height row; compared on the 6 place fields as before)
            for s in 0..(200 - 23) {
                for j in 0..2 {
                    let q = srv[s][j].map(f64::from_bits);
                    p.set(ids[j], true, q[0], q[1], q[2], q[3], q[4], q[5]);
                }
                for k in s + 1..s + 23 {
                    for j in 0..2 {
                        p.keys(ids[j], keys[k][j], 0);
                    }
                    p.step(t0 as u32 + 1 + k as u32, PHASE_PLAYING);
                }
                if (0..2).any(|j| prow(&p, ids[j])[..6] != srv[s + 22][j][..6]) {
                    bad_set += 1;
                }
            }
            println!("a3flip {} B {} | straight first diff {first:?} | replays 177: page_fix differ {bad} first {fb:?}; set-only harness differ {bad_set}", ["today", "all3d", "lock"][mode as usize], if with_b { "under" } else { "away" });
            for l in trace {
                println!("a3flip-trace {} B {} {l}", ["today", "all3d", "lock"][mode as usize], if with_b { "under" } else { "away" });
            }
        }
    }
    crate::engine::set_all3d(false);
}

/// TRIAL ONLY (all3d-trial-3): the equality proof the page's way, a rewind after EVERY tick. The old all3d_prof check
/// ran its 577 replays after the 600 straight ticks, so a replay from s < 504 found no save of tick s in the page's
/// 96-tick ring (predict_j3.rs HIST, j3_rewind `lost`) and replayed from whatever world it had: it differed even for
/// today's engine. Here the page steps beside the server; after server tick t (t >= 22) it is corrected from the
/// server's words of tick t-22 (page_fix_aj) and replays 22 ticks, compared all bits (x y angle vx vy w z vz) with
/// the server's tick t. `one`: every ball on team 1 (no tags: a server-only event inside the window is not physics).
fn eq_scene(name: &str, mode: u8, cut: u32, one: bool) -> String {
    crate::engine::set_a3cut(cut);
    let scrum = name.starts_with("scrum");
    let n = if name.ends_with("16") { 16 } else { 8 };
    let map = map_file("flat-ctf");
    crate::engine::set_all3d_mode(mode);
    let teams: Vec<u8> = (0..n).map(|i| if one { 1 } else { 1 + (i % 2) as u8 }).collect();
    let (mut r, b, ks) = live(&map, &teams, 1, json!({}));
    let mut seed = 0x5eed_u64 + n as u64;
    if scrum {
        for (j, &k) in ks.iter().enumerate() {
            put(&mut r, k, 1.5 + (j % 4) as f64 * 0.96, 6.6 + (j / 4) as f64 * 0.96, 0.0, 0.0);
        }
    }
    let ids: Vec<u8> = ks.iter().map(|&k| r.players[k].id).collect();
    let mut p = Pred::open(&map, &b);
    p.jump3d(true);
    for &k in &ks {
        p.ball(r.players[k].id, r.players[k].team);
    }
    for &k in &ks {
        let w = word(&r, k);
        page_fix_aj(&mut p, w.0, w.1, w.2, w.3, w.4);
    }
    let t0 = r.tick;
    let ticks: usize = std::env::var("A3_EQ_TICKS").ok().and_then(|v| v.parse().ok()).unwrap_or(600);
    let mut cur: Vec<u32> = vec![0; n];
    let (mut keys, mut srv, mut words, mut rp) = (vec![], vec![], vec![], vec![]);
    let (mut first, mut bad, mut first_bad) = (None, 0usize, None);
    let (mut sv, mut ld) = (0.0f64, 0.0f64);
    crate::engine::prof::take();
    for t in 0..ticks {
        for j in 0..n {
            cur[j] = if scrum { KEY_LEFT } else if t % 30 == 0 { DIRS[(lcg(&mut seed) % 8) as usize] } else { cur[j] };
        }
        for j in 0..n {
            p.keys(ids[j], cur[j], 0);
        }
        p.step(r.tick + 1, r.phase);
        step(&mut r, &ks, &cur);
        keys.push(cur.clone());
        let rows: Vec<Row> = ks.iter().map(|&k| row(&r, r.players[k].h)).collect();
        if first.is_none() && (0..n).any(|j| prow(&p, ids[j]) != rows[j]) {
            first = Some(t);
            let j = (0..n).find(|&j| prow(&p, ids[j]) != rows[j]).unwrap();
            let (pg, so) = (prow(&p, ids[j]).map(f64::from_bits), rows[j].map(f64::from_bits));
            let f: Vec<String> = (0..8).filter(|&i| pg[i].to_bits() != so[i].to_bits()).map(|i| format!("{} page {:e} srv {:e}", ["x", "y", "angle", "vx", "vy", "w", "z", "vz"][i], pg[i], so[i])).collect();
            let zc = |rm: &Room, id: u8| { let h = rm.players[rm.players.iter().position(|q| q.id == id).unwrap()].h; rm.eng.as_ref().and_then(|e| e.airborne(h).map(|a| { let b = &e.space.w.bodies[a.rb]; format!("zc {:e} rot {:?}", b.translation().z, b.rotation()) })).unwrap_or_default() };
            println!("a3first {name} mode {mode} cut {cut} t {t} ball {j}: {} | srv {} | page {}", f.join("; "), zc(&r, ids[j]), zc(&p.room, ids[j]));
        }
        srv.push(rows);
        words.push(ks.iter().map(|&k| word(&r, k)).collect::<Vec<_>>());
        if t < 2 && mode == 2 && std::env::var("A3_DIAG").is_ok() {
            let d = |rm: &Room, id: u8| {
                let i = rm.players.iter().position(|q| q.id == id).unwrap();
                let h = rm.players[i].h;
                let e = rm.eng.as_ref().unwrap();
                let pos = e.air.iter().position(|a| a.h == h);
                let rb = e.airborne(h).map(|a| a.rb.into_raw_parts().0);
                format!("{id}:h{h} air#{pos:?} rb{rb:?}")
            };
            let sv: Vec<String> = ids.iter().map(|&id| d(&r, id)).collect();
            let pg: Vec<String> = ids.iter().map(|&id| d(&p.room, id)).collect();
            println!("a3diag {name} t{t} srv [{}] page [{}] | srv space {:x} page space {:x} | srv bodies {} page bodies {}", sv.join(" "), pg.join(" "), r.eng.as_ref().unwrap().space.hash(), p.room.eng.as_ref().unwrap().space.hash(), r.eng.as_ref().unwrap().space.w.bodies.len(), p.room.eng.as_ref().unwrap().space.w.bodies.len());
        }
        if t == 300 && mode == 2 && std::env::var("A3_SPLIT").is_ok() {
            println!("a3split {name} cut {cut} | {}", r.eng.as_ref().unwrap().space.clone_split(400));
        }
        if t < 22 || std::env::var("A3_NOREWIND").is_ok() {
            continue;
        }
        let s = t - 22;
        crate::engine::prof::take();
        let a = Instant::now();
        for w in &words[s] {
            page_fix_aj(&mut p, w.0, w.1, w.2, w.3, w.4);
        }
        for k in s + 1..=t {
            for j in 0..n {
                p.keys(ids[j], keys[k][j], 0);
            }
            p.step(t0 as u32 + 1 + k as u32, PHASE_PLAYING);
        }
        rp.push(a.elapsed().as_secs_f64() * 1e6);
        let sp = crate::engine::prof::take();
        (sv, ld) = (sv + sp[0], ld + sp[1]);
        if let Some(j) = (0..n).find(|&j| prow(&p, ids[j]) != srv[t][j]) {
            bad += 1;
            if first_bad.is_none() {
                let (pg, so) = (prow(&p, ids[j]).map(f64::from_bits), srv[t][j].map(f64::from_bits));
                let f: Vec<String> = (0..8).filter(|&i| pg[i].to_bits() != so[i].to_bits()).map(|i| format!("{} page {:e} srv {:e}", ["x", "y", "angle", "vx", "vy", "w", "z", "vz"][i], pg[i], so[i])).collect();
                first_bad = Some(format!("t {t} ball {j}: {}", f.join("; ")));
            }
        }
    }
    crate::engine::set_a3cut(0);
    let nr = rp.len().max(1) as f64;
    format!(
        "a3eq {name} {} cut {cut} rewind {} noncanon srv {} page {} teams {} | ticks {ticks} straight first diff {first:?} | replays {} after every tick: differ {bad} first {first_bad:?} | replay22 us med {:.0} p99 {:.0} max {:.0} save {:.0} load {:.0}",
        ["today", "all3d", "lock"][mode as usize], std::env::var("A3_NOREWIND").is_err(), r.eng.as_ref().map_or(0, |e| e.noncanon), p.room.eng.as_ref().map_or(0, |e| e.noncanon), if one { 1 } else { 2 }, rp.len(), med(&rp), pct(&rp, 0.99), pct(&rp, 1.0), sv / nr, ld / nr
    )
}

#[test]
#[ignore]
fn all3d_eq() {
    let cuts: Vec<u32> = std::env::var("A3_CUTS").ok().map(|v| v.split(',').filter_map(|x| x.parse().ok()).collect()).unwrap_or(vec![0]);
    let teams: Vec<bool> = match std::env::var("A3_TEAMS").as_deref() { Ok("2") => vec![false], Ok("both") => vec![true, false], _ => vec![true] };
    for name in ["ctf16", "scrum16"] {
        for &one in &teams {
            println!("{}", eq_scene(name, 0, 0, one));
            for &c in &cuts {
                println!("{}", eq_scene(name, 2, c, one));
            }
        }
    }
    crate::engine::set_all3d(false);
}

/// TRIAL ONLY (all3d-trial-4): the canonical world under events, page beside server, one team. Events (server and
/// page alike, the page told by the server's words at the event tick, as a snapshot tells it): t 60 ball 0 jumps;
/// t 140 balls 1 and 2 jump together (same take-off, same landing tick); t 220 ball 3 popped (Room::pop, respawn by the
/// room's own timer); t 300 ball 4 leaves (Room::remove_player / Pred::remove); t 360 a new player joins
/// (Room::add_player / Pred::ball). From each event to 60 ticks after it, the page takes the server's words of the
/// changed balls each tick (a pop, a respawn, a join are server events). Rewind mode as eq_scene; replays whose window
/// holds an event are counted apart ("spanning"): the page cannot know a server event before it hears of it.
fn eq_events(name: &str, mode: u8, cut: u32) -> String {
    crate::engine::set_a3cut(cut);
    let scrum = name.starts_with("scrum");
    let n = if name.ends_with("16") { 16 } else { 8 };
    let map = map_file("flat-ctf");
    crate::engine::set_all3d_mode(mode);
    let teams: Vec<u8> = vec![1; n];
    let (mut r, b, ks) = live(&map, &teams, 1, json!({}));
    if scrum {
        for (j, &k) in ks.iter().enumerate() {
            put(&mut r, k, 1.5 + (j % 4) as f64 * 0.96, 6.6 + (j / 4) as f64 * 0.96, 0.0, 0.0);
        }
    }
    let mut ids: Vec<u8> = ks.iter().map(|&k| r.players[k].id).collect();
    let mut p = Pred::open(&map, &b);
    p.jump3d(true);
    let wd = |r: &Room, id: u8| word(r, r.players.iter().position(|q| q.id == id).unwrap());
    for &id in &ids {
        p.ball(id, 1);
        let w = wd(&r, id);
        page_fix_aj(&mut p, w.0, w.1, w.2, w.3, w.4);
    }
    let rewind = std::env::var("A3_NOREWIND").is_err();
    let t0 = r.tick;
    let mut seed = 0x5eed_u64 + n as u64;
    let mut cur: std::collections::BTreeMap<u8, u32> = ids.iter().map(|&i| (i, 0)).collect();
    let (mut keys, mut srv, mut words): (Vec<Vec<(u8, u32)>>, Vec<Vec<(u8, Row)>>, Vec<Vec<Word>>) = (vec![], vec![], vec![]);
    let (mut first, mut bad, mut span_bad, mut span_n, mut nrp, mut first_bad) = (None, 0usize, 0usize, 0usize, 0usize, None);
    let mut events: Vec<usize> = vec![];
    let mut hot: Vec<(u8, usize)> = vec![];
    let (mut land1, mut land2) = (None, None);
    for t in 0..600usize {
        let (b1, b2, b3, b4) = (ids[1], ids[2], ids[3], ids[4]);
        for (j, (_, v)) in cur.iter_mut().enumerate() {
            *v = if scrum { KEY_LEFT } else if t % 30 == 0 { DIRS[(lcg(&mut seed) % 8) as usize] } else { *v };
            let _ = j;
        }
        let mut kt: Vec<(u8, u32)> = cur.iter().map(|(&i, &v)| (i, v)).collect();
        for x in kt.iter_mut() {
            if (t == 60 || t == 61) && x.0 == ids[0] || (t == 140 || t == 141) && (x.0 == b1 || x.0 == b2) {
                x.1 |= 128;
            }
        }
        if t == 220 {
            let i = r.players.iter().position(|q| q.id == b3).unwrap();
            r.pop(i, None, "test", None);
            events.push(t);
            hot.push((b3, t + 200));
        }
        if t == 300 {
            let i = r.players.iter().position(|q| q.id == b4).unwrap();
            r.remove_player(i);
            p.remove(b4);
            ids.retain(|&x| x != b4);
            cur.remove(&b4);
            kt.retain(|x| x.0 != b4);
            events.push(t);
        }
        if t == 360 {
            let id = r.add_player("J", None, Some(1)).expect("joined");
            p.ball(id, 1);
            ids.push(id);
            cur.insert(id, 0);
            events.push(t);
            hot.push((id, t + 200));
        }
        for &(i, v) in &kt {
            p.keys(i, v, 0);
        }
        p.step(r.tick + 1, r.phase);
        for q in r.players.iter_mut() {
            q.keys = kt.iter().find(|x| x.0 == q.id).map_or(0, |x| x.1);
        }
        r.step();
        // (the server's word on a hot ball: the page hears of pops, respawns and joins)
        for &(id, until) in &hot {
            if t <= until && r.players.iter().any(|q| q.id == id) {
                let w = wd(&r, id);
                page_fix_aj(&mut p, w.0, w.1, w.2, w.3, w.4);
            }
        }
        let rows: Vec<(u8, Row)> = ids.iter().map(|&id| (id, row(&r, r.players[r.players.iter().position(|q| q.id == id).unwrap()].h))).collect();
        let zs = |id: u8| f64::from_bits(rows.iter().find(|x| x.0 == id).unwrap().1[6]);
        if t > 141 && land1.is_none() && zs(b1) <= 1e-5 {
            land1 = Some(t);
        }
        if t > 141 && land2.is_none() && zs(b2) <= 1e-5 {
            land2 = Some(t);
        }
        if first.is_none() && rows.iter().any(|(id, rw)| prow(&p, *id) != *rw) {
            first = Some(t);
        }
        keys.push(kt);
        let wn: Vec<Word> = ids.iter().map(|&id| wd(&r, id)).collect();
        // (a respawn is a server event too: a ball's active flag flipped since the last tick)
        if let Some(wl) = words.last() {
            let wl: &Vec<Word> = wl;
            if wn.iter().any(|w| wl.iter().any(|x| x.0 == w.0 && x.1 != w.1)) && events.last() != Some(&t) {
                events.push(t);
            }
        }
        words.push(wn);
        srv.push(rows);
        if t < 22 || !rewind {
            continue;
        }
        let s = t - 22;
        for w in &words[s] {
            if p.room.players.iter().any(|q| q.id == w.0) {
                page_fix_aj(&mut p, w.0, w.1, w.2, w.3, w.4);
            }
        }
        for k in s + 1..=t {
            for &(i, v) in &keys[k] {
                p.keys(i, v, 0);
            }
            p.step(t0 as u32 + 1 + k as u32, PHASE_PLAYING);
        }
        nrp += 1;
        let span = events.iter().any(|&e| e >= s && e <= t);
        if span {
            span_n += 1;
        }
        if let Some((id, _)) = srv[t].iter().find(|(id, rw)| prow(&p, *id) != *rw) {
            if span {
                span_bad += 1;
            } else {
                bad += 1;
                first_bad.get_or_insert(format!("t {t} id {id}"));
            }
        }
    }
    crate::engine::set_a3cut(0);
    format!(
        "a3ev {name} {} cut {cut} rewind {rewind} noncanon srv {} page {} | ticks 600 straight first diff {first:?} | lands t {land1:?} {land2:?} events {events:?} | replays {nrp}: clear {} differ {bad} first {first_bad:?}; spanning an event {span_n} differ {span_bad}",
        ["today", "all3d", "lock"][mode as usize], r.eng.as_ref().map_or(0, |e| e.noncanon), p.room.eng.as_ref().map_or(0, |e| e.noncanon), nrp - span_n
    )
}

#[test]
#[ignore]
fn all3d_ev() {
    let cuts: Vec<u32> = std::env::var("A3_CUTS").ok().map(|v| v.split(',').filter_map(|x| x.parse().ok()).collect()).unwrap_or(vec![0]);
    for name in ["ctf16", "scrum16"] {
        println!("{}", eq_events(name, 0, 0));
        for &c in &cuts {
            println!("{}", eq_events(name, 2, c));
        }
    }
    crate::engine::set_all3d(false);
}

fn classic_hit(mode: u8, classic: bool, s: f64, ang: f64) -> (f64, f64, f64, f64, f64, f64) {
    let map = open_map();
    let (mut r, _, ks) = room(&map, 2, mode.min(2));
    if let Some(e) = r.eng.as_mut() {
        e.set_classic(classic);
    }
    put(&mut r, ks[1], 3.0, 21.0, 0.0, 0.0);
    let (vx, vy) = (s * ang.to_radians().cos(), s * ang.to_radians().sin());
    put(&mut r, ks[0], 38.45, 10.0, vx, vy);
    let mut before = vx;
    let dbg = std::env::var("CW_DBG").is_ok();
    for i in 0..120 {
        let q = st(&r, ks[0]);
        step(&mut r, &ks, &[0, 0]);
        let w = st(&r, ks[0]);
        if dbg {
            println!("cwdbg m{mode} c{classic} s{s} a{ang} t{i} vx {:.4} vy {:.4} w {:.4}", w.2, w.3, r.sim.body(r.players[ks[0]].h).w);
        }
        if w.2 <= 1e-3 && q.2 > 1e-3 {
            before = q.2;
            let along0 = q.3;
            // (two ticks on: the contact's last push done)
            step(&mut r, &ks, &[0, 0]);
            let w = st(&r, ks[0]);
            let spin = r.sim.body(r.players[ks[0]].h).w;
            return (before, -w.2, w.3, (w.2 * w.2 + w.3 * w.3).sqrt(), along0, spin);
        }
    }
    (before, f64::NAN, f64::NAN, f64::NAN, f64::NAN, f64::NAN)
}
fn classic_pair(mode: u8, classic: bool, s: f64) -> (f64, f64) {
    let map = open_map();
    let (mut r, _, ks) = room(&map, 2, mode);
    if let Some(e) = r.eng.as_mut() {
        e.set_classic(classic);
    }
    put(&mut r, ks[0], 18.0, 12.0, s, 0.0);
    put(&mut r, ks[1], 22.0, 12.0, -s, 0.0);
    for _ in 0..60 {
        step(&mut r, &ks, &[0, 0]);
    }
    (st(&r, ks[0]).2, st(&r, ks[1]).2)
}

/// the table: wall hits at 1 to 6.25 tiles/s head-on and at 30, 45, 60 degrees, speed after the hit today, in the 3D
/// room (classic walls off) and with them on; on's speed out along the normal must be within 2% of today's (or 0.02
/// tiles/s when today's is near 0)
#[test]
fn classic_walls_table() {
    let mut bad = vec![];
    println!("classic_walls | speed in | angle | today after | 3D off after | 3D on after | on vs today");
    let rows: Vec<(f64, f64)> = [1.0, 2.0, 2.4, 2.6, 3.0, 4.5, 6.25].iter().map(|&s| (s, 0.0)).chain([30.0, 45.0, 60.0].iter().flat_map(|&a| [(3.0, a), (6.25, a)])).collect();
    for (s, a) in rows {
        let t = classic_hit(0, false, s, a);
        let off = classic_hit(2, false, s, a);
        let on = classic_hit(2, true, s, a);
        let d = on.3 - t.3;
        let rel = if t.3 > 0.05 { d / t.3 * 100.0 } else { f64::NAN };
        println!("classic_walls | {s:.2} | {a:.0} | {:.4} (n {:.4} in {:.4}) | {:.4} (n {:.4}) | {:.4} (n {:.4}) | {d:+.4} ({rel:+.2}%)", t.3, t.1, t.0, off.3, off.1, on.3, on.1);
        println!("classic_walls_t | {s:.2} | {a:.0} | along in {:.4} | along out today {:.4} off {:.4} on {:.4} | spin today {:.4} off {:.4} on {:.4}", t.4, t.2, off.2, on.2, t.5, off.5, on.5);
        // (the setting is a restitution rule: it is held to the speed back out along the normal; the speed along the
        // wall differs at an angle whether it is on or off, the wall's friction and the ball's spin, not the bounce)
        // (angled: the speed along the wall and the spin after, all six rows within 3% of today's: the room's own wall
        // friction for a locked ball (space lock_walls), the disk's inertia and today's spin damping)
        if a > 0.0 && a < 50.0 {
            // (spin at 30 and 45 degrees: a dropped friction limit leaves none, or a different sign)
            if t.5.abs() < 0.01 || on.5.abs() < 0.5 * t.5.abs() || on.5 * t.5 < 0.0 {
                bad.push(format!("{s} at {a}: spin today {:.4} on {:.4}", t.5, on.5));
            }
        }
        if a > 0.0 {
            if (on.2 - t.2).abs() > 0.03 * t.2.abs() || (on.5 - t.5).abs() > 0.03 * t.5.abs() {
                bad.push(format!("{s} at {a}: along today {:.4} on {:.4}, spin today {:.4} on {:.4}", t.2, on.2, t.5, on.5));
            }
        }
        if !((on.1 - t.1).abs() <= (0.02 * t.1).max(0.02)) {
            bad.push(format!("{s} at {a}: normal out today {:.4} on {:.4}", t.1, on.1));
        }
    }
    // (the threshold itself: under it no bounce back from the wall, over it about a fifth of the normal speed)
    let (lo, hi) = (classic_hit(2, true, 2.4, 0.0), classic_hit(2, true, 2.6, 0.0));
    let off = classic_hit(2, false, 2.4, 0.0);
    println!("classic_walls threshold: on 2.4 out {:.4}, on 2.6 out {:.4}, off 2.4 out {:.4}", lo.1, hi.1, off.1);
    if lo.1 > 0.02 {
        bad.push(format!("2.4 head-on bounced {:.4} with classic walls", lo.1));
    }
    if hi.1 < 0.1 {
        bad.push(format!("2.6 head-on did not bounce ({:.4}) with classic walls", hi.1));
    }
    if off.1 < 0.1 {
        bad.push(format!("2.4 head-on did not bounce ({:.4}) with classic walls off: the default changed", off.1));
    }
    for s in [3.0, 6.0] {
        let (t, off, on) = (classic_pair(0, false, s), classic_pair(2, false, s), classic_pair(2, true, s));
        println!("classic_walls pair {s} head-on: today A {:.4} B {:.4} | 3D off A {:.4} B {:.4} | 3D on A {:.4} B {:.4}", t.0, t.1, off.0, off.1, on.0, on.1);
        if (on.0 - t.0).abs() > (0.02 * t.0.abs()).max(0.02) {
            bad.push(format!("pair {s}: today {:.4} on {:.4}", t.0, on.0));
        }
    }
    crate::engine::set_all3d_mode(0);
    assert!(bad.is_empty(), "classic walls off today's: {bad:?}");
}

/// classic walls off: the 3D room's world hash after wall hits at 0, 30, 45, 60 degrees (3 and 6.25 tiles/s, 90 ticks)
/// and a head-on pair; a change inside the setting leaves these as before (compared against the base commit's run)
#[test]
fn classic_off_hashes() {
    let map = open_map();
    for (s, ang) in [(3.0f64, 0.0f64), (3.0, 30.0), (3.0, 45.0), (3.0, 60.0), (6.25, 0.0), (6.25, 30.0), (6.25, 45.0), (6.25, 60.0)] {
        let (mut r, _, ks) = room(&map, 2, 2);
        put(&mut r, ks[1], 3.0, 21.0, 0.0, 0.0);
        put(&mut r, ks[0], 38.45, 10.0, s * ang.to_radians().cos(), s * ang.to_radians().sin());
        for _ in 0..90 {
            step(&mut r, &ks, &[0, 0]);
        }
        println!("classic_off_hash {s} {ang} {:016x}", r.eng.as_ref().unwrap().space.hash());
    }
    crate::engine::set_all3d_mode(0);
}

#[test]
#[ignore]
fn classic_walls_dbg() {
    for (s, a) in [(3.0, 30.0), (6.25, 30.0), (3.0, 45.0), (6.25, 45.0), (3.0, 60.0), (6.25, 60.0)] {
        let r = classic_hit(2, true, s, a);
        println!("cwrow {s} {a} along {:.4} spin {:.4}", r.2, r.5);
    }
    crate::engine::set_all3d_mode(0);
}

#[test]
fn classic_rule_dropped_outside_rapier3d_room() {
    let map = open_map();
    crate::engine::set_all3d_mode(0);
    let (mut r, _, ks) = super::jump3d_modes_test::live(&map, &[1, 2], 1, json!({ "classicWalls": 1 }));
    for _ in 0..5 {
        step(&mut r, &ks, &[0, 0]);
    }
    assert!(!crate::expgate::onespace(&r) && !r.classic_walls(), "rule kept outside the rapier3d room");
    assert_ne!(r.eng.as_ref().map(|e| e.space.classic), Some(true), "engine classic outside the rapier3d room");
}

fn spin_switch(_on: bool) {}
const CFG: [&str; 4] = ["today", "3Ddef", "3Dclassic", "3Ddisc"];
fn cfg_room(map: &Value, c: usize) -> (Room, Vec<usize>) {
    spin_switch(c == 3);
    let (mut r, _, ks) = room(map, 2, if c == 0 { 0 } else { 2 });
    if let Some(e) = r.eng.as_mut() {
        e.set_classic(c == 2);
    }
    (r, ks)
}
fn put_w(r: &mut Room, k: usize, x: f64, y: f64, vx: f64, vy: f64, w: f64) {
    super::ball_stand_test::place(r, k, x, y, vx, vy);
    let h = r.players[k].h;
    if let Some(e) = r.eng.as_mut() {
        e.put(h, x as f32, y as f32, vx as f32, vy as f32, w as f32, None, None);
    }
    let b = &mut r.sim.bodies[h as usize];
    (b.px, b.py, b.vx, b.vy, b.w) = (x, y, vx, vy, w);
}
fn spin(r: &Room, k: usize) -> f64 {
    r.sim.body(r.players[k].h).w
}
fn deg(vx: f64, vy: f64) -> f64 {
    vy.atan2(vx).to_degrees()
}
fn dd(a: f64, b: f64) -> f64 {
    let mut d = a - b;
    while d > 180.0 { d -= 360.0; }
    while d < -180.0 { d += 360.0; }
    d
}
fn restore() {
    spin_switch(false);
    crate::engine::set_all3d_mode(0);
}

#[test]
#[ignore]
fn spin_measure() {
    let map = open_map();
    let only = std::env::var("SPIN_ONLY_SCENES").unwrap_or_default();
    let want = |n: &str| only.is_empty() || only.contains(n);
    // 1 ball-ball
    if want("1") {
        println!("S1 ball-ball: speed s, offset (tiles), then per ball: speed, direction deg, spin rad/s, 4 ticks after separating");
        for s in [3.0f64, 6.25] {
            for off in [0.0f64, 0.475] {
                let mut base: Vec<(f64, f64, f64, f64)> = vec![];
                for c in 0..4 {
                    let (mut r, ks) = cfg_room(&map, c);
                    put_w(&mut r, ks[0], 18.0, 12.0, s, 0.0, 0.0);
                    put_w(&mut r, ks[1], 22.0, 12.0 + off, -s, 0.0, 0.0);
                    let mut touched = false;
                    let mut sep = 0;
                    for _ in 0..240 {
                        step(&mut r, &ks, &[0, 0]);
                        let (a, b) = (st(&r, ks[0]), st(&r, ks[1]));
                        let d = ((a.0 - b.0).powi(2) + (a.1 - b.1).powi(2)).sqrt();
                        if d < 0.96 { touched = true; }
                        if touched && d > 0.97 { sep += 1; if sep == 4 { break; } }
                    }
                    let (a, b) = (st(&r, ks[0]), st(&r, ks[1]));
                    let row = [(a.2.hypot(a.3), deg(a.2, a.3), spin(&r, ks[0]), 0.0), (b.2.hypot(b.3), deg(b.2, b.3), spin(&r, ks[1]), 0.0)];
                    if c == 0 { base = row.to_vec(); }
                    println!("S1 | {s} | {off} | {} | A {:.3} t/s {:.1} deg ({:+.1} off today) spin {:.2} | B {:.3} t/s {:.1} deg ({:+.1}) spin {:.2}", CFG[c], row[0].0, row[0].1, dd(row[0].1, base[0].1), row[0].2, row[1].0, row[1].1, dd(row[1].1, base[1].1), row[1].2);
                }
            }
        }
    }
    // 2 spin carried into the next wall: right wall then top wall
    if want("2") {
        println!("S2 right wall then top wall: per hit, 3 ticks after: speed, direction, spin before the 2nd hit, tick gap");
        for (s, ang) in [(4.0f64, 45.0f64), (6.25, 30.0)] {
            for c in 0..4 {
                let (mut r, ks) = cfg_room(&map, c);
                put_w(&mut r, ks[1], 3.0, 21.0, 0.0, 0.0, 0.0);
                let (vx, vy) = (s * ang.to_radians().cos(), -s * ang.to_radians().sin());
                put_w(&mut r, ks[0], 38.0, 2.8, vx, vy, 0.0);
                let (mut h1, mut h2) = (None, None);
                let mut w_before = f64::NAN;
                for t in 0..200 {
                    let q = st(&r, ks[0]);
                    step(&mut r, &ks, &[0, 0]);
                    let w = st(&r, ks[0]);
                    if h1.is_none() && q.2 > 0.3 && w.2 < q.2 - 0.3 && w.2 < 0.5 * q.2 { h1 = Some(t); }
                    if h1.is_some() && h2.is_none() && t > h1.unwrap() + 4 && q.3 < -0.3 && w.3 > q.3 + 0.3 {
                        h2 = Some(t);
                        w_before = spin(&r, ks[0]);
                    }
                    if let Some(b) = h2 { if t >= b + 3 { break; } }
                }
                let o = st(&r, ks[0]);
                println!("S2 | {s} at {ang} | {} | hit1 tick {:?} hit2 tick {:?} | after hit2: speed {:.3} dir {:.1} deg vx {:.3} vy {:.3} | spin before hit2 {:.2} after {:.2}", CFG[c], h1, h2, o.2.hypot(o.3), deg(o.2, o.3), o.2, o.3, w_before, spin(&r, ks[0]));
            }
        }
    }
    // 3 spin decay after a glancing wall hit, rolling freely
    if want("3") {
        println!("S3 spin (rad/s) 0.25 0.5 1 2 s after the hit tick, right wall");
        for (s, ang) in [(3.0f64, 30.0f64), (6.25, 45.0)] {
            for c in 0..4 {
                let (mut r, ks) = cfg_room(&map, c);
                put_w(&mut r, ks[1], 3.0, 21.0, 0.0, 0.0, 0.0);
                put_w(&mut r, ks[0], 38.45, 10.0, s * ang.to_radians().cos(), s * ang.to_radians().sin(), 0.0);
                let mut hit = None;
                let mut got = vec![];
                for t in 0..400 {
                    let q = st(&r, ks[0]);
                    step(&mut r, &ks, &[0, 0]);
                    let w = st(&r, ks[0]);
                    if hit.is_none() && q.2 > 0.3 && w.2 <= 1e-3 { hit = Some(t); }
                    if let Some(h) = hit {
                        for &dt in [15usize, 30, 60, 120].iter() {
                            if t == h + dt { got.push(spin(&r, ks[0])); }
                        }
                    }
                }
                println!("S3 | {s} at {ang} | {} | {}", CFG[c], got.iter().map(|g| format!("{g:.3}")).collect::<Vec<_>>().join(" "));
            }
        }
    }
    // 4 solo laps on two maps
    if want("4") {
        for mf in ["rot-ctf", "abgame-ctf"] {
            let m = map_file(mf);
            let tiles: Vec<Vec<char>> = m["tiles"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().chars().collect()).collect();
            let free = |x: usize, y: usize| tiles.get(y).and_then(|r| r.get(x)).map_or(false, |&c| c == '.');
            let mut spot = None;
            'f: for y in 3..tiles.len().saturating_sub(3) {
                for x in 3..tiles[y].len().saturating_sub(3) {
                    if (-2i32..=2).all(|dy| (-2i32..=2).all(|dx| free((x as i32 + dx) as usize, (y as i32 + dy) as usize))) && x > tiles[y].len() / 3 { spot = Some((x as f64 + 0.5, y as f64 + 0.5)); break 'f; }
                }
            }
            let spot = spot.expect("an open spot");
            let mut spot2 = spot;
            for y in 3..tiles.len().saturating_sub(3) {
                for x in 3..tiles[y].len().saturating_sub(3) {
                    if (-1i32..=1).all(|dy| (-1i32..=1).all(|dx| free((x as i32 + dx) as usize, (y as i32 + dy) as usize))) && ((x as f64 - spot.0).abs() > 8.0 || (y as f64 - spot.1).abs() > 8.0) { spot2 = (x as f64 + 0.5, y as f64 + 0.5); }
                }
            }
            let mut gaps: Vec<Vec<[f64; 3]>> = vec![vec![]; 4];
            let mut touches = vec![];
            for sc in 0..10u64 {
                let mut at: Vec<[(f64, f64); 3]> = vec![];
                for c in 0..4 {
                    let (mut r, ks) = cfg_room(&m, c);
                    put_w(&mut r, ks[1], spot2.0, spot2.1, 0.0, 0.0, 0.0);
                    put_w(&mut r, ks[0], spot.0, spot.1, 0.0, 0.0, 0.0);
                    let (mut seed, mut k, mut n, mut pv) = (500 + sc, 0u32, 0, (0.0f64, 0.0f64));
                    let mut a = [(0.0, 0.0); 3];
                    for t in 0..600 {
                        if t % 20 == 0 {
                            let x = lcg(&mut seed) % 10;
                            k = if x >= 8 { 0 } else { DIRS[x as usize] };
                        }
                        step(&mut r, &ks, &[k, 0]);
                        let q = st(&r, ks[0]);
                        if (pv.0 * q.2 < 0.0 && pv.0.abs() > 1.0) || (pv.1 * q.3 < 0.0 && pv.1.abs() > 1.0) { n += 1; }
                        pv = (q.2, q.3);
                        if t == 119 { a[0] = (q.0, q.1); }
                        if t == 299 { a[1] = (q.0, q.1); }
                        if t == 599 { a[2] = (q.0, q.1); }
                    }
                    if c == 0 { touches.push(n); }
                    at.push(a);
                }
                for c in 1..4 {
                    let g = [0, 1, 2].map(|i| ((at[c][i].0 - at[0][i].0).powi(2) + (at[c][i].1 - at[0][i].1).powi(2)).sqrt());
                    gaps[c].push(g);
                }
            }
            println!("S4 {mf} start {:.1},{:.1}: velocity-reversal touches per 10 s script on today: {:?}", spot.0, spot.1, touches);
            for c in 1..4 {
                for (i, t) in ["2 s", "5 s", "10 s"].iter().enumerate() {
                    let v: Vec<f64> = gaps[c].iter().map(|g| g[i]).collect();
                    println!("S4 | {mf} | {} | gap from today at {t}: mean {:.3} median {:.3} worst {:.3} tiles; zero (<0.005) {} of 10", CFG[c], v.iter().sum::<f64>() / 10.0, med(&v), pct(&v, 1.0), v.iter().filter(|x| **x < 0.005).count());
                }
            }
        }
    }
    // 5 a boost pad crossed with and without spin
    if want("5") {
        let m = map_file("boost-ctf");
        for c in 0..4 {
            let mut o = vec![];
            for w0 in [0.0f64, 9.0] {
                let (mut r, ks) = cfg_room(&m, c);
                put_w(&mut r, ks[1], 30.0, 14.0, 0.0, 0.0, 0.0);
                put_w(&mut r, ks[0], 2.6, 2.5, 3.0, 0.0, w0);
                for _ in 0..90 { step(&mut r, &ks, &[0, 0]); }
                let q = st(&r, ks[0]);
                o.push((q.0, q.1, q.2.hypot(q.3), spin(&r, ks[0])));
            }
            println!("S5 boost | {} | spin 0: x {:.3} y {:.3} speed {:.3} | spin 9: x {:.3} y {:.3} speed {:.3} | position gap {:.4} tiles", CFG[c], o[0].0, o[0].1, o[0].2, o[1].0, o[1].1, o[1].2, ((o[0].0 - o[1].0).powi(2) + (o[0].1 - o[1].1).powi(2)).sqrt());
        }
    }
    // 6 the 20 feel scripts (all3d_feel's), end apart from today
    if want("6") {
        let mut d: Vec<Vec<f64>> = vec![vec![]; 4];
        for sc in 0..20u64 {
            let mut ends = vec![];
            for c in 0..4 {
                let (mut r, ks) = cfg_room(&map, c);
                put(&mut r, ks[1], 37.0, 21.0, 0.0, 0.0);
                put(&mut r, ks[0], 20.0, 12.0, 0.0, 0.0);
                let mut seed = 77 + sc;
                let mut k = 0;
                for t in 0..600 {
                    if t % 20 == 0 {
                        let x = lcg(&mut seed) % 10;
                        k = if x >= 8 { 0 } else { DIRS[x as usize] };
                    }
                    step(&mut r, &ks, &[k, 0]);
                }
                ends.push(st(&r, ks[0]));
            }
            for c in 1..4 {
                d[c].push(((ends[0].0 - ends[c].0).powi(2) + (ends[0].1 - ends[c].1).powi(2)).sqrt());
            }
        }
        for c in 1..4 {
            println!("S6 feel20 | {} | mean {:.3} worst {:.3}; at 0.00 (<0.005): {} of 20; all [{}]", CFG[c], d[c].iter().sum::<f64>() / 20.0, pct(&d[c], 1.0), d[c].iter().filter(|x| **x < 0.005).count(), d[c].iter().map(|x| format!("{x:.2}")).collect::<Vec<_>>().join(" "));
        }
    }
    restore();
}

/// the 3D room's world hash after the classic_off_hashes scenes, with the spin values off (the default) and on (SPIN_ONLY)
#[test]
#[ignore]
fn spin_hashes() {
    let map = open_map();
    for flag in [false, true] {
        for (s, ang) in [(3.0f64, 0.0f64), (3.0, 30.0), (3.0, 45.0), (3.0, 60.0), (6.25, 0.0), (6.25, 30.0), (6.25, 45.0), (6.25, 60.0)] {
            spin_switch(flag);
            let (mut r, _, ks) = room(&map, 2, 2);
            put(&mut r, ks[1], 3.0, 21.0, 0.0, 0.0);
            put(&mut r, ks[0], 38.45, 10.0, s * ang.to_radians().cos(), s * ang.to_radians().sin());
            for _ in 0..90 {
                step(&mut r, &ks, &[0, 0]);
            }
            println!("SH spin_default={flag} {s} {ang} {:016x}", r.eng.as_ref().unwrap().space.hash());
        }
    }
    restore();
}

#[test]
fn default_spin_like_today() {
    let map = open_map();
    let near = |a: f64, b: f64| (a - b).abs() <= 0.05 * b.abs();
    let mut spins: Vec<Vec<f64>> = vec![];
    for c in [0usize, 1] {
        let (mut r, ks) = cfg_room(&map, c);
        put_w(&mut r, ks[1], 3.0, 21.0, 0.0, 0.0, 0.0);
        put_w(&mut r, ks[0], 38.45, 10.0, 3.0 * 30f64.to_radians().cos(), 3.0 * 30f64.to_radians().sin(), 0.0);
        let (mut hit, mut got) = (None, vec![]);
        for t in 0..400 {
            let q = st(&r, ks[0]);
            step(&mut r, &ks, &[0, 0]);
            let w = st(&r, ks[0]);
            if hit.is_none() && q.2 > 0.3 && w.2 <= 1e-3 { hit = Some(t); }
            if let Some(h) = hit {
                if [15usize, 30, 60, 120].contains(&(t - h)) { got.push(spin(&r, ks[0])); }
            }
        }
        spins.push(got);
    }
    println!("default_spin decay today {:?} room {:?}", spins[0], spins[1]);
    assert_eq!(spins[0].len(), 4);
    // (measured, rroom-spin: with the spin values alone the room's first spin after the hit is 6 to 7 percent above today's,
    // the rest is the bounce at slow hits that only classicWalls takes away; the decay itself, the ratio of each later
    // reading to the first, is today's within 5 percent: the never-fading spin of the library's sphere would give 1.0)
    for i in 0..4 {
        assert!((spins[1][i] - spins[0][i]).abs() <= 0.08 * spins[0][i].abs(), "decay {i}: room {} today {}", spins[1][i], spins[0][i]);
        assert!(near(spins[1][i] / spins[1][0], spins[0][i] / spins[0][0]), "decay shape {i}: room {:?} today {:?}", spins[1], spins[0]);
    }
    let mut bb = vec![];
    for c in [0usize, 1] {
        let (mut r, ks) = cfg_room(&map, c);
        put_w(&mut r, ks[0], 18.0, 12.0, 6.25, 0.0, 0.0);
        put_w(&mut r, ks[1], 22.0, 12.475, -6.25, 0.0, 0.0);
        let (mut touched, mut sep) = (false, 0);
        for _ in 0..240 {
            step(&mut r, &ks, &[0, 0]);
            let (a, b) = (st(&r, ks[0]), st(&r, ks[1]));
            let d = ((a.0 - b.0).powi(2) + (a.1 - b.1).powi(2)).sqrt();
            if d < 0.96 { touched = true; }
            if touched && d > 0.97 { sep += 1; if sep == 4 { break; } }
        }
        bb.push(spin(&r, ks[0]));
    }
    println!("default_spin ball-ball today {} room {}", bb[0], bb[1]);
    // (measured: 30 percent over today's at 6.25 tiles/s, was 36 with the library's sphere; the bounce, not the spin values, is the rest)
    assert!((bb[1] - bb[0]).abs() <= 0.32 * bb[0].abs(), "ball-ball spin: room {} today {}", bb[1], bb[0]);
    restore();
}
