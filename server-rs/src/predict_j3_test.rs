//! The page's predictor with the Jump 3D rule against the server's room (handover-01): the same scripted player (run,
//! jump, keys held in the air, double jump, land, run off an open edge) gives the same bits every tick; a replay of 22
//! ticks across the jump, the landing and the edge fall gives the straight run's bits (invariant 7).
//! `cargo test -p tb-room --release --features space --lib predict_j3_test -- --test-threads=1`
//! TB_J3_TRACE=<file>: the room's run as JSON (map, start, keys, rows) for the module's test (room-wasm/tools/j3-pred.mjs)
use super::predict::Pred;
use super::{base, Room, PHASE_PLAYING};
use crate::sim::{KEY_DOWN, KEY_RIGHT};
use serde_json::{json, Value};

const KEY_JUMP: u32 = 128;
const NS: usize = 240;
const BACK: usize = 22;

/// a floor with an open end on the right (no wall), one spawn
pub(crate) fn j3_map() -> Value {
    let mut rows = vec![format!("{}{}", "#".repeat(20), " ".repeat(10))];
    for y in 1..15 {
        let mut r: Vec<char> = format!("#{}{}", ".".repeat(19), " ".repeat(10)).chars().collect();
        if y == 14 {
            r[2] = 'r';
        }
        rows.push(r.into_iter().collect());
    }
    rows.push(format!("{}{}", "#".repeat(20), " ".repeat(10)));
    json!({ "id": "j3-pred", "name": "J3 pred", "author": "test", "mode": "ctf", "tiles": rows, "jump": true })
}
fn base_of(map: &Value) -> Value {
    base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": { "jump3d": 1 } } }))
}
/// the script: Right all along, a jump at 8, Down held in the air 14..20, the air jump at 22, landing, then on Right
/// off the open end (x 20) and down
pub(crate) fn keys(t: usize) -> u32 {
    let mut k = KEY_RIGHT;
    if (8..10).contains(&t) || (22..24).contains(&t) {
        k |= KEY_JUMP;
    }
    if (14..20).contains(&t) {
        k |= KEY_DOWN;
    }
    k
}
/// x, y, angle, vx, vy, w, height, vertical speed (0 on the floor), as bits
type Row = [u64; 8];
fn row(room: &Room, h: i32) -> Row {
    let b = room.sim.body(h);
    let a = room.sim.ground.as_ref().and_then(|g| g.air.get(&h).copied()).unwrap_or_default();
    [b.px, b.py, b.angle, b.vx, b.vy, b.w, a.z, a.vz].map(f64::to_bits)
}
pub(crate) const START: (f64, f64) = (12.5, 9.5);

/// the server's room: (tick before the first step, the ball's id, rows before the first step and after each)
fn room_run() -> (u32, u8, Vec<Row>, Vec<super::j3_page_test::AirRow>) {
    let map = j3_map();
    let mut b = base_of(&map);
    b["players"] = json!([{ "name": "A", "team": 1 }]);
    let mut room = Room::from_map(&map, &b, &[1]).expect("map engine");
    room.is_private = true;
    room.settings["rules"] = json!({ "jump3d": 1 });
    room.start_countdown();
    room.phase_ends = room.tick + 1;
    for _ in 0..3000 {
        if room.phase == PHASE_PLAYING {
            break;
        }
        room.step();
    }
    room.step();
    let h = room.players[0].h;
    room.sim.set_transform(h, START.0, START.1, 0.0);
    room.sim.set_velocity(h, 0.0, 0.0);
    room.sim.set_angular_velocity(h, 0.0);
    let pl = &mut room.players[0];
    (pl.ppx, pl.ppy, pl.pvx, pl.pvy) = (START.0, START.1, 0.0, 0.0);
    let (t0, id) = (room.tick, room.players[0].id);
    let mut out = vec![row(&room, h)];
    // (each row's height as the snapshot carries it: j3_page_test.rs)
    let srv_air = |r: &Room| if r.flying(0) { super::j3_page_test::air_row(r, 0) } else { let a = super::j3_page_test::air_row(r, 0); super::j3_page_test::floor_row(a.4, a.5) };
    let mut wx = vec![srv_air(&room)];
    for t in 0..NS {
        room.players[0].keys = keys(t);
        room.step();
        if !room.players[0].alive {
            eprintln!("room: dead at t{t}");
            break;
        }
        out.push(row(&room, h));
        wx.push(srv_air(&room));
        if t % 10 == 0 || std::env::var_os("TB_J3_EVERY").is_some() {
            let r = out.last().unwrap().map(f64::from_bits);
            eprintln!("room t{t} x {:.3} y {:.3} vx {:.3} vy {:.3} z {:.4} vz {:.3} air3d {}", r[0], r[1], r[3], r[4], r[6], r[7], room.j3_air(0));
        }
    }
    (t0, id, out, wx)
}
fn pred_open(id: u8, s: &Row) -> Pred {
    let map = j3_map();
    let mut p = Pred::open(&map, &base_of(&map));
    p.jump3d(true);
    p.ball(id, 1);
    let s = s.map(f64::from_bits);
    p.set(id, true, s[0], s[1], s[2], s[3], s[4], s[5]);
    p
}
fn first_diff(a: &[Row], b: &[Row]) -> Option<(usize, usize)> {
    a.iter().zip(b).enumerate().find_map(|(t, (x, y))| x.iter().zip(y).position(|(p, q)| p != q).map(|k| (t, k)))
}

#[test]
fn predict_j3_matches_the_room_and_replays() {
    let (t0, id, want, wx) = room_run();
    let up = want.iter().position(|r| f64::from_bits(r[6]) > 0.0).expect("it jumps");
    let down = want.iter().skip(up).position(|r| f64::from_bits(r[6]) == 0.0).expect("it lands") + up;
    let off = want.iter().skip(down).position(|r| f64::from_bits(r[6]) > 0.0).map(|k| k + down);
    eprintln!("room: up t{up}, landed t{down}, off the edge t{off:?}, rows {}", want.len());
    assert!(off.is_some(), "it falls off the open end");
    if let Ok(f) = std::env::var("TB_J3_TRACE") {
        let rows: Vec<Vec<String>> = want.iter().map(|r| r.iter().map(|b| format!("{b:016x}")).collect()).collect();
        let keys: Vec<u32> = (0..want.len() - 1).map(keys).collect();
        // (each row's height as the snapshot carries it, for the module's replay to correct as the page does: z, vz,
        // sf, up, drag, Jump key; floats as bits)
        let air: Vec<Value> = wx.iter().map(|a| json!([format!("{:016x}", a.0.to_bits()), format!("{:016x}", a.1.to_bits()), a.2, a.3 as u8, format!("{:016x}", a.4.to_bits()), a.5 as u8])).collect();
        std::fs::write(f, json!({ "map": j3_map(), "base": base_of(&j3_map()), "t0": t0, "id": id, "keys": keys, "rows": rows, "air": air }).to_string()).unwrap();
    }
    // the predictor straight on
    let mut p = pred_open(id, &want[0]);
    let mut got = vec![want[0]];
    for t in 0..want.len() - 1 {
        p.keys(id, keys(t), 0);
        p.step(t0 + 1 + t as u32, PHASE_PLAYING);
        got.push(row(&p.room, p.room.players[0].h));
    }
    assert_eq!(first_diff(&want, &got), None, "(first differing tick, field: x y angle vx vy w z vz)");
    // a replay of 22 ticks after every tick from 22 on: the ball put back as it was 22 ticks before, the ticks since
    // stepped again
    let mut p = pred_open(id, &want[0]);
    let mut bad = None;
    let mut across = [false; 3];
    for t in 0..want.len() - 1 {
        p.keys(id, keys(t), 0);
        p.step(t0 + 1 + t as u32, PHASE_PLAYING);
        let n = t + 1;
        if n > BACK {
            let k0 = n - BACK;
            let s = want[k0].map(f64::from_bits);
            // (as the page corrects: the height row where the page's newest differs, j3_page_test.rs)
            super::j3_page_test::page_fix(&mut p, id, true, [s[0], s[1], s[2], s[3], s[4], s[5]], wx[k0]);
            for k in k0..n {
                p.keys(id, keys(k), 0);
                p.step(t0 + 1 + k as u32, PHASE_PLAYING);
            }
            for (j, at) in [Some(up), Some(down), off].into_iter().enumerate() {
                across[j] |= at.is_some_and(|a| k0 < a && a <= n);
            }
        }
        if row(&p.room, p.room.players[0].h) != want[n] && bad.is_none() {
            bad = Some(n);
        }
    }
    assert_eq!(bad, None, "the first tick a 22-tick replay ends off the room's bits");
    assert_eq!(across, [true; 3], "replays across the jump, the landing and the edge fall");
}
