//! Standing on another ball through the page's replays (ball-stand; tests only, a child of predict_grav.rs): your ball
//! dropped onto another at rest in a Room, and the page's predictor put back 1 to 8 ticks before every tick and replayed
//! (client.ts reconcile: both balls set, your JumpState and footing of then), against the Room at that tick: how far
//! your ball's replay ends from the Room's, and the two balls' overlap the page's world has against the Room's.
use super::{footing_of, jump_out};
use crate::room::ball_stand_test::{place, PX};
use crate::room::predict::Pred;
use crate::room::{base, Room, PHASE_PLAYING};
use crate::sim::{KEY_LEFT, KEY_RIGHT, KEY_UP};
use serde_json::{json, Value};

const R: f64 = 0.475;
const FLOOR: f64 = 15.0;

fn setup(feel: u32, coll: u32) -> (Value, Value) {
    let map = crate::room::ball_stand_test::map(11.0);
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": { "collide": coll } } }));
    b["phys"]["gravityFeel"] = feel.into();
    (map, b)
}
#[derive(Clone)]
struct Tick {
    tick: u32,
    balls: Vec<[u64; 6]>,
    jump: Vec<f64>,
    foot: (bool, bool, f64),
    line: String,
    /// the other ball's keys in this tick's step (the snapshot's word for it)
    bk: u32,
}
/// the trace's line (STAND_TRACE): your ball, its jump state's landing numbers, every contact of its body
fn line(r: &Room, i: usize) -> String {
    let h = r.players[i].h;
    let b = r.sim.body(h);
    let j = &r.players[i].gj.jump;
    let mut s = format!("y {:.5} vy {:+.4} vx {:+.4} w {:+.3} | af {} lw {} coy {} rising {} cd {} |", b.py, b.vy, b.vx, b.w, j.af, j.lw, j.coy, j.rising as u8, j.cooldown);
    for (o, a, c) in r.contacts_of(h) {
        let k = match r.sim.shapes.get(o as usize).and_then(|x| x.as_ref()).map(|x| x.kind) {
            Some(crate::sim::Kind::Ball) => "ball",
            Some(crate::sim::Kind::Wall) => "wall",
            _ => "other",
        };
        let ny = if a { c.ny } else { -c.ny };
        s += &format!(" [{k} touch {} on {} n {} toi {} ny {:+.2} sep {:+.5} imp {:.4}]", c.touching as u8, c.enabled as u8, c.count, c.toi_prev as u8, ny, c.sep[0], c.imp[0]);
    }
    s
}
fn bits(b: &crate::sim::Body) -> [u64; 6] {
    [b.px.to_bits(), b.py.to_bits(), b.angle.to_bits(), b.vx.to_bits(), b.vy.to_bits(), b.w.to_bits()]
}
fn ovl(a: &[u64; 6], b: &[u64; 6]) -> f64 {
    let f = |v: u64| f64::from_bits(v);
    2.0 * R - (f(a[0]) - f(b[0])).hypot(f(a[1]) - f(b[1]))
}
/// the Room's run: A (yours) dropped `h` tiles onto B at rest, keys from `keys(tick, a_x - b_x)`
fn room_run(feel: u32, coll: u32, h: f64, n: usize, keys: fn(usize, f64) -> u32) -> (Vec<Tick>, Vec<u8>) {
    room_run_b(feel, coll, h, n, keys, |_| 0)
}
/// (and the other ball pressing `bkeys(tick)`)
fn room_run_b(feel: u32, coll: u32, h: f64, n: usize, keys: fn(usize, f64) -> u32, bkeys: fn(usize) -> u32) -> (Vec<Tick>, Vec<u8>) {
    let (map, mut b) = setup(feel, coll);
    b["players"] = json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 1 }]);
    let mut room = Room::from_map(&map, &b, &[1, 1]).expect("map engine");
    room.is_private = true;
    room.settings["rules"] = json!({ "collide": coll });
    room.start_countdown();
    room.phase_ends = room.tick + 1;
    for _ in 0..3000 {
        if room.phase == PHASE_PLAYING {
            break;
        }
        room.step();
    }
    room.step();
    let idx = [room.players.iter().position(|p| p.name == "A").unwrap(), room.players.iter().position(|p| p.name == "B").unwrap()];
    place(&mut room, idx[1], 12.5, FLOOR - R - 0.001, 0.0, 0.0);
    place(&mut room, idx[0], 4.5, FLOOR - R - 0.001, 0.0, 0.0);
    for _ in 0..40 {
        for p in room.players.iter_mut() {
            p.keys = 0;
        }
        room.step();
    }
    let by = room.sim.body(room.players[idx[1]].h).py;
    place(&mut room, idx[0], 12.53, by - 2.0 * R - h, 0.0, 0.0);
    room.step();
    let ids: Vec<u8> = idx.iter().map(|&i| room.players[i].id).collect();
    let order: Vec<u8> = room.players.iter().filter(|p| p.h >= 0).map(|p| p.id).collect();
    let snap = |room: &Room, bk: u32| {
        let mut jump = vec![];
        jump_out(&room.players[idx[0]].gj.jump, &mut jump);
        let f = footing_of(room, room.players[idx[0]].h, &order);
        Tick { tick: room.tick, balls: idx.iter().map(|&i| bits(room.sim.body(room.players[i].h))).collect(), jump, foot: (f.0, f.1, f.4), line: line(room, idx[0]), bk }
    };
    let mut out = vec![snap(&room, 0)];
    for k in 1..=n {
        let dx = f64::from_bits(out[k - 1].balls[0][0]) - f64::from_bits(out[k - 1].balls[1][0]);
        for p in room.players.iter_mut() {
            p.keys = 0;
        }
        room.players[idx[0]].keys = keys(k, dx);
        room.players[idx[1]].keys = bkeys(k);
        room.step();
        out.push(snap(&room, bkeys(k)));
    }
    (out, ids)
}
#[derive(Debug, Default)]
pub(crate) struct Found {
    /// furthest a replay's end of your ball was from the Room's (tiles), how many replays ended off by over 0.0001
    pub far: f64,
    pub off: usize,
    /// the most the page's world had the balls overlap (tiles), and the Room's most over the same ticks
    pub page_ovl: f64,
    pub room_ovl: f64,
    /// the most the page's overlap differed from the Room's at the same tick (tiles)
    pub ovl_diff: f64,
    /// the furthest replay, step by step (STAND_TRACE=<part of the case's name> prints it)
    pub trace: Vec<String>,
}
fn page_run(feel: u32, coll: u32, want: &[Tick], ids: &[u8], lag: usize, keys: fn(usize, f64) -> u32) -> Found {
    page_run_sum(feel, coll, want, ids, lag, keys).0
}
/// (and the sum over the ticks of how far each replay's end was from the Room's)
fn page_run_sum(feel: u32, coll: u32, want: &[Tick], ids: &[u8], lag: usize, keys: fn(usize, f64) -> u32) -> (Found, f64) {
    let (map, base) = setup(feel, coll);
    let mut p = Pred::open(&map, &base);
    for &id in ids {
        p.ball(id, 1);
    }
    let mut f = Found::default();
    let mut sum = 0.0;
    let n = want.len() - 1;
    for t in 1..=n {
        let k0 = if lag == 0 || t == 1 { t } else { t.saturating_sub(lag).max(2) };
        if lag > 0 || t == 1 {
            let st = &want[k0 - 1];
            for (k, &id) in ids.iter().enumerate() {
                let v = st.balls[k].map(f64::from_bits);
                p.set(id, true, v[0], v[1], v[2], v[3], v[4], v[5]);
            }
            p.jump(ids[0], &st.jump);
            p.ground_hint(ids[0], k0 > 1, st.foot.0, st.foot.1, st.foot.2);
        }
        let mut tr = vec![format!("  from tick {} (room): {}", k0 - 1, want[k0 - 1].line)];
        for k in k0..=t {
            let dx = f64::from_bits(want[k - 1].balls[0][0]) - f64::from_bits(want[k - 1].balls[1][0]);
            p.keys(ids[0], keys(k, dx), 0);
            // (the other ball: the keys the snapshot replayed from has for it, held, as the page does; stepped straight
            // through (lag 0), each tick's own)
            p.keys(ids[1], if lag == 0 { want[k].bk } else { want[k0 - 1].bk }, 0);
            p.step(want[k].tick, PHASE_PLAYING);
            tr.push(format!("  tick {k} page: {}", line(&p.room, 0)));
            tr.push(format!("  tick {k} room: {}", want[k].line));
        }
        let a = bits(p.room.sim.body(p.room.players[0].h));
        let b = bits(p.room.sim.body(p.room.players[1].h));
        let w = &want[t];
        let d = (f64::from_bits(a[0]) - f64::from_bits(w.balls[0][0])).hypot(f64::from_bits(a[1]) - f64::from_bits(w.balls[0][1]));
        sum += d;
        if d > f.far {
            f.far = d;
            f.trace = tr;
        }
        if d > 0.0001 {
            f.off += 1;
        }
        let (po, ro) = (ovl(&a, &b), ovl(&w.balls[0], &w.balls[1]));
        f.page_ovl = f.page_ovl.max(po);
        f.room_ovl = f.room_ovl.max(ro);
        f.ovl_diff = f.ovl_diff.max((po - ro).abs());
    }
    (f, sum)
}
fn none(_: usize, _: f64) -> u32 {
    0
}
fn balance(_: usize, dx: f64) -> u32 {
    if dx > 0.03 { KEY_LEFT } else if dx < -0.03 { KEY_RIGHT } else { 0 }
}
fn jump_at_60(k: usize, _: f64) -> u32 {
    if (60..64).contains(&k) { KEY_UP } else { 0 }
}
type Case = (&'static str, f64, fn(usize, f64) -> u32);
pub(crate) const CASES: [Case; 4] = [("drop 1, no key", 1.0, none), ("drop 3, no key", 3.0, none), ("drop 1, balancing", 1.0, balance), ("drop 0.5, jump off", 0.5, jump_at_60)];

/// every case at each lag (0: stepped straight through; 2 ticks is about 35 ms, 5 about 80 ms), a line each: the
/// furthest replay (px), the most the page's overlap differed from the Room's (px); `page`: the feel the page plays
pub(crate) fn sweep(feel: u32, page: u32, coll: u32) -> Vec<(String, usize, Found)> {
    let mut out = vec![];
    for (name, h, keys) in CASES {
        let (want, ids) = room_run(feel, coll, h, 150, keys);
        for lag in [0, 1, 2, 4, 5, 8] {
            let f = page_run(page, coll, &want, &ids, lag, keys);
            eprintln!("STANDPRED room feel {feel} page feel {page} collide {coll} {name} lag {lag}: your ball off the room by up to {:.4} px ({} replays off); overlap page {:.2} px, room {:.2} px, most apart {:.2} px", f.far * PX, f.off, f.page_ovl * PX, f.room_ovl * PX, f.ovl_diff * PX);
            if std::env::var("STAND_TRACE").is_ok_and(|v| format!("{name} lag {lag} feel {feel}").contains(v.as_str())) && feel == page {
                eprintln!("{}", f.trace.join("\n"));
            }
            out.push((name.to_string(), lag, f));
        }
    }
    out
}

/// the page's replays against the Room, feel 5 and feel 6: stepped straight through (lag 0) to the bit; replayed from 1
/// to 8 ticks back your ball within 1 px of the Room and the two balls' overlap within 1 px of the Room's (the replays
/// were never to the bit on a ball resting on another: feel 5 is off by up to 0.6 px the same way). The control: a page
/// on feel 5 against a room on feel 6 (a page that ignored the room's gf) draws them overlapping by over 0.5 px more
#[test]
fn ball_stand_pred_replays() {
    for feel in [5, 6] {
        for (name, lag, f) in sweep(feel, feel, 0) {
            if lag == 0 {
                assert!(f.far == 0.0 && f.ovl_diff == 0.0, "feel {feel} {name}: stepped straight through, off by {:.6}", f.far);
            }
            assert!(f.far * PX < 1.0 && f.ovl_diff * PX < 1.0, "feel {feel} {name} lag {lag}: {f:?}");
        }
    }
    let worst = sweep(6, 5, 0).into_iter().filter(|(_, lag, _)| *lag == 0).map(|(_, _, f)| f.ovl_diff).fold(0.0, f64::max);
    eprintln!("STANDPRED control: a feel 5 page on a feel 6 room, overlap off by up to {:.2} px", worst * PX);
    assert!(worst * PX > 0.5, "the control saw nothing: {:.3} px", worst * PX);
}

fn b_right_30(k: usize) -> u32 {
    if k >= 30 { KEY_RIGHT } else { 0 }
}
fn b_right_34(k: usize) -> u32 {
    if k >= 34 { KEY_RIGHT } else { 0 }
}
fn b_right_38(k: usize) -> u32 {
    if k >= 38 { KEY_RIGHT } else { 0 }
}
fn b_left_20(k: usize) -> u32 {
    if k >= 20 { KEY_LEFT } else { 0 }
}
fn b_right_60(k: usize) -> u32 {
    if k >= 60 { KEY_RIGHT } else { 0 }
}
fn b_jump_60(k: usize) -> u32 {
    if (60..66).contains(&k) { KEY_UP } else { 0 }
}
fn b_shuffle(k: usize) -> u32 {
    if k < 20 { 0 } else if (k / 7) % 2 == 0 { KEY_LEFT } else { KEY_RIGHT }
}
type CaseB = (&'static str, f64, fn(usize, f64) -> u32, fn(usize) -> u32);
/// the other ball pressing keys the page does not know for the replayed ticks (it holds the snapshot's): B walks out
/// from under a 3-tile drop (a graze at 30; a landing on a ball that has just set off at 34, 38 and from 2 and 5 tiles), B walks off while A rests on it, B jumps
/// under A, B shuffles left and right under A (who balances or not)
pub(crate) const CASES_B: [CaseB; 9] = [
    ("drop 3, B walks out at 30", 3.0, none, b_right_30),
    ("drop 3, B walks at 34", 3.0, none, b_right_34),
    ("drop 3, B walks at 38", 3.0, none, b_right_38),
    ("drop 2, B walks left at 20", 2.0, none, b_left_20),
    ("drop 5, B walks at 38", 5.0, none, b_right_38),
    ("drop 0.5, B walks off at 60", 0.5, none, b_right_60),
    ("drop 0.5, B jumps at 60", 0.5, none, b_jump_60),
    ("drop 1, B shuffles", 1.0, none, b_shuffle),
    ("drop 1, B shuffles, A balancing", 1.0, balance, b_shuffle),
];
/// every unknown-keys case at each lag: (name, lag, the furthest your ball's replay ended from the Room's, the sum over
/// the ticks of how far each replay ended: the corrections a page would draw, tiles); `page`: the feel the page plays
pub(crate) fn sweep_b(feel: u32, page: u32) -> Vec<(String, usize, f64, f64)> {
    let mut out = vec![];
    for (name, h, keys, bkeys) in CASES_B {
        let (want, ids) = room_run_b(feel, 0, h, 150, keys, bkeys);
        for lag in [0, 1, 2, 4, 5, 8] {
            let (f, sum) = page_run_sum(page, 0, &want, &ids, lag, keys);
            eprintln!("STANDPRED-B room feel {feel} page feel {page} {name} lag {lag}: your ball off the room by up to {:.3} px, sum over 150 ticks {:.2} px ({} replays off); overlap page {:.2} px, room {:.2} px", f.far * PX, sum * PX, f.off, f.page_ovl * PX, f.room_ovl * PX);
            out.push((name.to_string(), lag, f.far, sum));
        }
    }
    out
}
/// the early hit with keys the page does not know (ball-stand-2: the 13m hold-out's question, "does the page now land
/// hard on a ball that is not where the room had it"): with the other ball pressing keys the page hears late, your
/// ball's replays on feel 6 end no further from the Room's than on feel 5, case by case and lag by lag (a landing is
/// over in the tick it happens, where the soft contact's sink-in took the other ball's next ticks too), and with every
/// key known (lag 0, nobody jumping) both are the Room to the bit. The control: a page on feel 5 against a room on
/// feel 6 is further off in total
#[test]
fn ball_stand_pred_unknown_keys() {
    let (a, b, ctl) = (sweep_b(5, 5), sweep_b(6, 6), sweep_b(6, 5));
    let mut tot = [0.0f64; 3];
    for ((x, y), c) in a.iter().zip(b.iter()).zip(ctl.iter()) {
        eprintln!("STANDPRED-B {} lag {}: feel 5 worst {:.3} px sum {:.2} px | feel 6 worst {:.3} px sum {:.2} px | feel 5 page on a feel 6 room sum {:.2} px", x.0, x.1, x.2 * PX, x.3 * PX, y.2 * PX, y.3 * PX, c.3 * PX);
        // (every key known and nobody jumping: to the bit; another ball's jump is never played by the page, predict_grav.rs
        // others_jump, so that case is off at lag 0 too and left out of the sums)
        if x.1 == 0 {
            if !x.0.contains("jumps") {
                assert!(x.2 == 0.0 && y.2 == 0.0, "{} stepped straight through: {} {}", x.0, x.2, y.2);
            }
            continue;
        }
        assert!(y.3 <= x.3 * 1.05 + 0.02 / PX, "{} lag {}: feel 6 replays further off than feel 5's: {:.3} px against {:.3} px", x.0, x.1, y.3 * PX, x.3 * PX);
        tot[0] += x.3;
        tot[1] += y.3;
        tot[2] += c.3;
    }
    eprintln!("STANDPRED-B total (lags 1 to 8): feel 5 {:.2} px, feel 6 {:.2} px, control (feel 5 page on a feel 6 room) {:.2} px", tot[0] * PX, tot[1] * PX, tot[2] * PX);
    assert!(tot[1] <= tot[0], "feel 6 in total: {:.2} px against feel 5's {:.2} px", tot[1] * PX, tot[0] * PX);
    assert!(tot[2] > tot[1] * 1.02, "the control saw nothing: {:.2} px against {:.2} px", tot[2] * PX, tot[1] * PX);
}
