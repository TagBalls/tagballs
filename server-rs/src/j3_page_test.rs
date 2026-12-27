use super::ball_stand_test::place;
use super::predict::Pred;
use super::predict_j3_test::j3_map;
use super::{base, Room, PHASE_PLAYING};
use serde_json::{json, Value};

/// a ball's height row: z, vz, sf, up, drag, Jump key
pub type AirRow = (f64, f64, u8, bool, f64, bool);
pub type Row = [u64; 8];

fn same(a: &AirRow, b: &AirRow) -> bool {
    a.0.to_bits() == b.0.to_bits() && a.1.to_bits() == b.1.to_bits() && a.2 == b.2 && a.3 == b.3 && a.4.to_bits() == b.4.to_bits() && a.5 == b.5
}
/// a room's (the server's or the predictor's) height row for player `i`
pub fn air_row(room: &Room, i: usize) -> AirRow {
    let h = room.players[i].h;
    let a = room.sim.ground.as_ref().and_then(|g| g.air.get(&h).copied()).unwrap_or_default();
    let d = if h >= 0 { room.sim.bodies[h as usize].damping } else { 0.0 };
    (a.z, a.vz, a.sf, a.up, d, room.players[i].pw.jump_key)
}
/// the server's row on the floor (no BF_AIR): its drag and Jump key, no height
pub fn floor_row(d: f64, jk: bool) -> AirRow {
    (0.0, 0.0, 0, false, d, jk)
}
/// the page's correction of ball `id` from a snapshot: its place always (Pred::set), then its height row only where the
/// page's world after the snapshot differs from the predictor's newest row. `srv`: the server's row (z 0 and not up when
/// it has no BF_AIR). Returns whether a height row was sent
pub fn page_fix(p: &mut Pred, id: u8, alive: bool, place: [f64; 6], srv: AirRow) -> bool {
    page_fix_aj(p, id, alive, place, srv, None)
}
thread_local! {
    /// tests: the server is an old one (no air jumps block, j3aj): page_fix_aj's `told` dropped (the control)
    pub static OLD_SERVER: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    /// tests: room_vs_pred's replays carry the snapshot's air jumps word (j3aj told, page_fix_aj) as a page on a new
    /// server gets it; off (the default): page_fix, as before. TB_J3_TOLD=1 turns it on for the whole run: the kept page
    /// tests then model a page on a new server (the closing's `pagetold` part), off a page on an old one
    pub static TOLD: std::cell::Cell<bool> = std::cell::Cell::new(std::env::var("TB_J3_TOLD").as_deref() == Ok("1"));
}
/// the predictor's newest air jumps used for player `i` (its air row's last column, predict_maps.rs AIR_ROW)
pub fn pred_aj(room: &Room, i: usize) -> u8 {
    let h = room.players[i].h;
    room.eng.as_ref().and_then(|e| e.airborne(h)).map_or(0, |a| a.air_jumps_used)
}
/// page_fix with the snapshot's air jumps block (j3aj): `told`, decodeSnapshot's `aj` for the ball (None: no block, or
/// no BF_AIR). The row is also sent where the server's word differs from the predictor's newest (rustPredictMaps.ts
/// push), with it; a row sent without it carries -1 (no air_aj call)
pub fn page_fix_aj(p: &mut Pred, id: u8, alive: bool, place: [f64; 6], srv: AirRow, told: Option<u8>) -> bool {
    let told = if OLD_SERVER.with(|o| o.get()) { None } else { told };
    let i = p.room.players.iter().position(|x| x.id == id).expect("a ball");
    let had_aj = pred_aj(&p.room, i);
    let had = air_row(&p.room, i);
    let srv_up = srv.0 > 0.0 || srv.3;
    let world = if srv_up {
        srv
    } else if had.0 > 0.0 || had.3 {
        // (land: z 0, vz 0, not up)
        (0.0, 0.0, srv.2, false, srv.4, srv.5)
    } else {
        // (the world's height left alone: the predictor's newest)
        (had.0, had.1, had.2, had.3, srv.4, srv.5)
    };
    p.set(id, alive, place[0], place[1], place[2], place[3], place[4], place[5]);
    if same(&world, &had) && told.is_none_or(|t| t == had_aj) {
        return false;
    }
    p.air(id, world.0, world.1, world.2, world.3, world.4, world.5);
    if let Some(t) = told {
        p.air_aj(id, t);
    }
    true
}
/// page_fix from a server room's player `i` (place and height row as the snapshot carries them)
pub fn page_fix_from(p: &mut Pred, srv: &Room, i: usize) -> bool {
    let h = srv.players[i].h;
    let b = srv.sim.body(h);
    let mut a = air_row(srv, i);
    if !srv.flying(i) {
        a = floor_row(a.4, a.5);
    }
    page_fix_aj(p, srv.players[i].id, b.active, [b.px, b.py, b.angle, b.vx, b.vy, b.w], a, srv.j3_aj_told(i))
}

/// every field of player `i`'s ball that says who flies it and how (debug dumps, TB_J3_DUMP)
pub fn dump(room: &Room, i: usize) -> String {
    let h = room.players[i].h;
    let b = room.sim.body(h);
    let a = room.sim.ground.as_ref().and_then(|g| g.air.get(&h).copied());
    let e = room.eng.as_ref();
    let eair = e.and_then(|e| e.airborne(h)).map(|x| (x.air_jumps_used, x.why));
    let est = e.and_then(|e| e.air_state(h));
    format!("tick {} rule {} eng {} erule {:?} p ({:e} {:e}) v ({:e} {:e}) w {:e} a {:e} air3d {} floor_on {} active {} air {:?} eng_air {:?} eng_state {:?} damp {:e} jk {}",
        room.tick, room.jump3d_on(), e.is_some(), e.map(|e| e.rule), b.px, b.py, b.vx, b.vy, b.w, b.angle, b.air3d, crate::engine::floor_enabled(h), b.active,
        a, eair, est, room.sim.bodies[h as usize].damping, room.players[i].pw.jump_key)
}

pub fn row(room: &Room, h: i32) -> Row {
    let b = room.sim.body(h);
    let a = room.sim.ground.as_ref().and_then(|g| g.air.get(&h).copied()).unwrap_or_default();
    [b.px, b.py, b.angle, b.vx, b.vy, b.w, a.z, a.vz].map(f64::to_bits)
}
fn first_diff<T: PartialEq>(a: &[T], b: &[T]) -> Option<usize> {
    a.iter().zip(b).position(|(x, y)| x != y).or(if a.len() != b.len() { Some(a.len().min(b.len())) } else { None })
}
pub fn pbase(rule: u32) -> Value {
    base::game(&json!({ "map": j3_map(), "isPrivate": true, "settings": { "bots": false, "rules": { "jump3d": rule } } }))
}

/// server room vs page predictor on j3_map, one ball: a start, keys a tick, a rule flip at a tick. Every tick's bits
/// straight, and a `back`-tick replay after every tick, corrected as the page corrects (page_fix). Returns (ticks in
/// the air on the server, straight first differing row, replay first bad row)
pub fn room_vs_pred(name: &str, start: (f64, f64), rule: u32, flip: Option<usize>, keys: fn(usize) -> u32, ns: usize, back: usize) -> (usize, Option<usize>, Option<usize>) {
    let map = j3_map();
    let mut b = pbase(rule);
    b["players"] = json!([{ "name": "A", "team": 1 }]);
    let mut room = Room::from_map(&map, &b, &[1]).expect("map engine");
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
    let h = room.players[0].h;
    place(&mut room, 0, start.0, start.1, 0.0, 0.0);
    room.sim.set_angular_velocity(h, 0.0);
    let (t0, id) = (room.tick, room.players[0].id);
    let srv_air = |r: &Room| if r.flying(0) { air_row(r, 0) } else { let a = air_row(r, 0); floor_row(a.4, a.5) };
    let mut want = vec![row(&room, h)];
    let mut wx = vec![srv_air(&room)];
    let mut wt = vec![room.j3_aj_told(0)];
    let dk: Option<usize> = std::env::var("TB_J3_DUMP").ok().and_then(|v| v.parse().ok());
    let mut sd = vec![dump(&room, 0)];
    let mut air = 0;
    for t in 0..ns {
        if flip == Some(t) {
            room.settings["rules"]["jump3d"] = json!(1 - rule);
        }
        room.players[0].keys = keys(t);
        room.step();
        if !room.players[0].alive {
            break;
        }
        air += room.flying(0) as usize;
        want.push(row(&room, h));
        wx.push(srv_air(&room));
        wt.push(room.j3_aj_told(0));
        sd.push(dump(&room, 0));
    }
    let open = |w: &Row| {
        let mut p = Pred::open(&map, &pbase(rule));
        p.jump3d(rule == 1);
        p.ball(id, 1);
        let s = w.map(f64::from_bits);
        p.set(id, true, s[0], s[1], s[2], s[3], s[4], s[5]);
        p
    };
    let flip_pred = |p: &mut Pred, t: usize| {
        if flip == Some(t) {
            p.jump3d(rule == 0);
        }
    };
    let mut p = open(&want[0]);
    let mut got = vec![want[0]];
    for t in 0..want.len() - 1 {
        flip_pred(&mut p, t);
        p.keys(id, keys(t), 0);
        p.step(t0 + 1 + t as u32, PHASE_PLAYING);
        got.push(row(&p.room, p.room.players[0].h));
        if dk.is_some_and(|k| t + 1 >= k.saturating_sub(1) && t + 1 <= k + 3) {
            eprintln!("dump {name} straight n {}\n  srv  {}\n  pred {}", t + 1, sd[t + 1], dump(&p.room, 0));
        }
    }
    let d = first_diff(&want, &got);
    let mut p = open(&want[0]);
    let mut bad = None;
    for t in 0..want.len() - 1 {
        flip_pred(&mut p, t);
        p.keys(id, keys(t), 0);
        p.step(t0 + 1 + t as u32, PHASE_PLAYING);
        let n = t + 1;
        if n > back {
            let k0 = n - back;
            let s = want[k0].map(f64::from_bits);
            let on_then = flip.map_or(rule == 1, |f| if k0 > f { rule == 0 } else { rule == 1 });
            p.jump3d(on_then);
            page_fix_aj(&mut p, id, true, [s[0], s[1], s[2], s[3], s[4], s[5]], wx[k0], if TOLD.with(|t| t.get()) { wt[k0] } else { None });
            let dumping = dk == Some(k0) && n == k0 + back;
            for k in k0..n {
                flip_pred(&mut p, k);
                p.keys(id, keys(k), 0);
                p.step(t0 + 1 + k as u32, PHASE_PLAYING);
                if dumping && (k + 1 <= k0 + 4 || row(&p.room, p.room.players[0].h) != want[k + 1]) {
                    eprintln!("dump {name} replay k0 {k0} n {}\n  srv  {}\n  pred {}", k + 1, sd[k + 1], dump(&p.room, 0));
                }
            }
        }
        if row(&p.room, p.room.players[0].h) != want[n] && bad.is_none() {
            bad = Some(n);
        }
    }
    eprintln!("page {name}: {} rows, {air} ticks in the air; straight first differing {d:?}; replay first bad {bad:?}", want.len());
    (air, d, bad)
}
