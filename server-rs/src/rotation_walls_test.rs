use super::ball_stand_test::place;
use super::{base, Room, PHASE_PLAYING};
use crate::space::geometry::{faces, Face};
use crate::space::{cell_at, grid_of, Cell};
use serde_json::{json, Value};

const LIMIT: f64 = 0.02;
const TICKS: usize = 150;
const SPEED: f64 = 1.5;

fn room(map: &Value, exp: Option<&str>) -> (Room, usize) {
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
    b["players"] = json!([{ "name": "P0", "team": 1 }, { "name": "P1", "team": 2 }]);
    let mut r = Room::from_map(map, &b, &[1, 2]).expect("map engine");
    r.is_private = true;
    let cfg = match exp { Some(e) => json!({ "map": map, "exp": e }), None => json!({ "map": map }) };
    crate::expgate::from_setup(&mut r, &cfg);
    if exp.is_some() {
        assert!(crate::expgate::onespace(&r), "the room did not take the mark");
    }
    crate::engine::set_all3d_mode(0);
    r.start_countdown();
    r.phase_ends = r.tick + 1;
    for _ in 0..3000 {
        if r.phase == PHASE_PLAYING {
            break;
        }
        r.step();
    }
    r.step();
    r.phase_ends = r.tick + 1_000_000;
    let k = r.players.iter().position(|p| p.name == "P0").unwrap();
    (r, k)
}

fn seg_d(px: f64, py: f64, f: &Face) -> f64 {
    let (ax, ay, ex, ey) = (f.a[0] as f64, f.a[1] as f64, (f.b[0] - f.a[0]) as f64, (f.b[1] - f.a[1]) as f64);
    let t = (((px - ax) * ex + (py - ay) * ey) / (ex * ex + ey * ey)).clamp(0.0, 1.0);
    (px - ax - ex * t).hypot(py - ay - ey * t)
}

struct Probe {
    face: usize,
    sx: f64,
    sy: f64,
    dx: f64,
    dy: f64,
    tile: (i32, i32),
}

fn probes(grid: &[Vec<char>], fs: &[Face]) -> Vec<Probe> {
    let mut out = vec![];
    for (wi, f) in fs.iter().enumerate() {
        let diag = f.dir >= 4;
        let n = ((f.len as f64 / if diag { std::f64::consts::SQRT_2 } else { 1.0 }).round() as i32).max(1);
        let (ex, ey) = ((f.b[0] - f.a[0]) as f64, (f.b[1] - f.a[1]) as f64);
        for k in 0..n {
            let fr = (k as f64 + 0.5) / n as f64;
            let (mx, my) = (f.a[0] as f64 + ex * fr, f.a[1] as f64 + ey * fr);
            for a in 0..8 {
                let ang = a as f64 * std::f64::consts::FRAC_PI_4;
                let r6 = |v: f64| (v * 1e6).round() / 1e6;
                let (dx, dy) = (r6(ang.cos()), r6(ang.sin()));
                if dx * f.n[0] as f64 + dy * f.n[1] as f64 > -0.2 {
                    continue;
                }
                let (sx, sy) = (mx - dx * 1.3, my - dy * 1.3);
                if cell_at(grid, sx.floor() as i32, sy.floor() as i32) != Cell::Open || fs.iter().any(|o| seg_d(sx, sy, o) < 0.6) {
                    continue;
                }
                // only bare floor between the start and the face: a boost, ice, portal, flag or hole there changes the
                // ball's way in both engines alike and says nothing about the wall
                let plain = (0..=13).all(|i| {
                    let t = i as f64 / 13.0 * 0.92;
                    let (qx, qy) = (sx + (mx - sx) * t, sy + (my - sy) * t);
                    [(0.0, 0.0), (-0.3, -0.3), (0.3, -0.3), (-0.3, 0.3), (0.3, 0.3)].iter().all(|(ox, oy)| {
                        let (cx, cy) = ((qx + ox).floor() as i32, (qy + oy).floor() as i32);
                        grid.get(cy as usize).and_then(|r| r.get(cx as usize)).map_or(false, |&c| c == '.' || crate::mapgrid::is_solid(c) || matches!(c, '7' | '9' | '1' | '3'))
                    }) && matches!(grid[qy.floor() as usize][qx.floor() as usize], '.' | '7' | '9' | '1' | '3')
                });
                if !plain {
                    continue;
                }
                out.push(Probe { face: wi, sx, sy, dx, dy, tile: (mx.floor() as i32, my.floor() as i32) });
            }
        }
    }
    out
}

/// a game lasts 14400 ticks: a fresh room every 60 probes (150 ticks each)
fn run(map: &Value, exp: Option<&str>, fs: &[Face], ps: &[Probe]) -> Vec<f64> {
    let mut out = vec![];
    for chunk in ps.chunks(60) {
        let (mut r, k) = room(map, exp);
        out.extend(run_chunk(&mut r, k, fs, chunk));
    }
    out
}
fn run_chunk(r: &mut Room, k: usize, fs: &[Face], ps: &[Probe]) -> Vec<f64> {
    ps.iter()
        .map(|p| {
            place(r, k, p.sx, p.sy, p.dx * SPEED, p.dy * SPEED);
            let h = r.players[k].h;
            if let Some(e) = r.eng.as_mut() {
                e.put(h, p.sx as f32, p.sy as f32, (p.dx * SPEED) as f32, (p.dy * SPEED) as f32, 0.0, None, None);
            }
            let f = &fs[p.face];
            let (ex, ey) = ((f.b[0] - f.a[0]) as f64, (f.b[1] - f.a[1]) as f64);
            let l2 = ex * ex + ey * ey;
            let mut m = 1e9f64;
            let (mut lx, mut ly) = (p.sx, p.sy);
            for _ in 0..TICKS {
                r.step();
                assert!(r.players.len() > k, "the probe's player left the room (phase {})", r.phase);
                let h = r.players[k].h;
                let (bx, by) = r.eng.as_ref().and_then(|e| e.air_state(h)).map_or_else(|| (r.sim.body(h).px, r.sim.body(h).py), |s| (s[0] as f64, s[1] as f64));
                if (bx - lx).hypot(by - ly) > 0.1 || !r.players[k].alive {
                    return f64::NAN;
                }
                (lx, ly) = (bx, by);
                if std::env::var("R3W_TRACE").is_ok() && r.tick % 10 == 0 {
                    println!("R3W trace tick {} ({bx:.3},{by:.3}) alive {}", r.tick, r.players[k].alive);
                }
                let u = ((bx - f.a[0] as f64) * ex + (by - f.a[1] as f64) * ey) / l2;
                if (0.0..=1.0).contains(&u) {
                    m = m.min((bx - f.a[0] as f64) * f.n[0] as f64 + (by - f.a[1] as f64) * f.n[1] as f64);
                }
            }
            m
        })
        .collect()
}

#[test]
#[ignore]
fn rotation_walls_reach_matches_the_floor() {
    let maps: Value = serde_json::from_str(include_str!("space/rotation24-maps.json")).unwrap();
    let want: Vec<String> = std::env::var("R3W_IDS").unwrap_or_default().split(',').filter(|s| !s.is_empty()).map(String::from).collect();
    let (mut tp, mut tf, mut maps_run) = (0usize, 0usize, 0usize);
    for (id, map) in maps.as_object().unwrap() {
        if !want.is_empty() && !want.contains(id) {
            continue;
        }
        let grid = grid_of(map);
        let fs = faces(&grid);
        let ps = probes(&grid, &fs);
        let truth = run(map, None, &fs, &ps);
        let got = run(map, Some("rapier3d"), &fs, &ps);
        let mut fails = vec![];
        let mut disturbed = 0;
        let (mut worst, mut at) = (0.0f64, String::from("-"));
        for (i, p) in ps.iter().enumerate() {
            if got[i].is_nan() || truth[i].is_nan() {
                disturbed += 1;
                continue;
            }
            let d = (got[i] - truth[i]).abs();
            let d = if got[i] > 1e8 && truth[i] > 1e8 { 0.0 } else if got[i] > 1e8 || truth[i] > 1e8 { 9.99 } else { d };
            if d > worst {
                worst = d;
                at = format!("tile {},{} heading {} (floor {:.3}, 3D {:.3}, face {:?}-{:?})", p.tile.0, p.tile.1, (p.dy.atan2(p.dx).to_degrees().round() as i32 + 360) % 360, truth[i], got[i], fs[p.face].a, fs[p.face].b);
            }
            if d > LIMIT {
                fails.push(i);
            }
        }
        let diag = ps.iter().filter(|p| fs[p.face].dir >= 4).count();
        let short = ps.iter().filter(|p| fs[p.face].len <= 1.5).count();
        // a probe that differs in the shared room is run again alone in a fresh room per engine (a probe's end state, a
        // pick-up or a spin left behind, can carry into the next one: wombo-combo tile 44,2 heading 315 differed only
        // in the shared room, the floor ball never reaching the face, and matched alone: floor 0.480, 3D 0.475)
        let first = fails.len();
        fails.retain(|&i| {
            let (t, g) = (run(map, None, &fs, &ps[i..=i])[0], run(map, Some("rapier3d"), &fs, &ps[i..=i])[0]);
            let same = !t.is_nan() && !g.is_nan() && (t > 1e8) == (g > 1e8) && (t > 1e8 || (t - g).abs() <= LIMIT);
            if same {
                println!("R3W   cleared alone: tile {},{} dir ({:.2},{:.2}) floor {t:.3} 3D {g:.3}", ps[i].tile.0, ps[i].tile.1, ps[i].dx, ps[i].dy);
            }
            !same
        });
        println!("R3W {id:20} (diagonal {diag}, short runs {short}) probes {:5} (disturbed, not judged {disturbed}) differ-in-room {first} fail {:4} worst-in-room {worst:.3} at {at}", ps.len(), fails.len());
        if std::env::var("R3W_ONLY_FAILS").is_ok() {
            for &i in &fails {
                println!("R3W   fail {id} tile {},{} dir ({:.2},{:.2}) floor {:.3} 3D {:.3}", ps[i].tile.0, ps[i].tile.1, ps[i].dx, ps[i].dy, truth[i], got[i]);
            }
        }
        tp += ps.len();
        tf += fails.len();
        maps_run += 1;
    }
    println!("R3W TOTAL maps {maps_run} probes {tp} fail {tf}");
    assert_eq!(tf, 0, "a ball must reach every drawn wall face as it does on the floor");
}
