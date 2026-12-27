//! launch-jump's tests (room-14c, gravity feel 7; tests only, a child of predict_grav.rs): a launch up gives the jumps
//! back (launchjump.rs), each case with its control (the rule off on the thread: OFF_TRY; or the phys's launchJump
//! false), and the page's predictor against the Room through a launch. LAUNCHJ lines print the numbers
//! (`cargo test launch_jump -- --nocapture`).
use super::jump_out;
use crate::room::ball_stand_test::place;
use crate::room::launchjump::OFF_TRY;
use crate::room::predict::Pred;
use crate::room::{base, Room, PHASE_PLAYING, PU_BLAST};
use crate::sim::KEY_UP;
use serde_json::{json, Value};

const R: f64 = 0.475;
const FLOOR: f64 = 39.0;

fn room_on(map: &Value, teams: &[u8], phys: Value) -> Room {
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": {} } }));
    if let Some(o) = phys.as_object() {
        for (k, v) in o {
            b["phys"][k] = v.clone();
        }
    }
    b["players"] = Value::Array(teams.iter().enumerate().map(|(k, t)| json!({ "name": format!("P{k}"), "team": t })).collect());
    let mut room = Room::from_map(map, &b, teams).expect("map engine");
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
    room
}
/// a 24 by 40 gravity box (gravity 11), floor at row 39, `cells` put in (x, y, char)
fn tall(cells: &[(usize, usize, char)]) -> Value {
    let mut rows: Vec<Vec<char>> = vec![vec!['#'; 24]];
    for y in 1..39 {
        let mut r: Vec<char> = format!("#{}#", ".".repeat(22)).chars().collect();
        if y == 38 {
            r[2] = 'r';
            r[21] = 'b';
            r[3] = 'R';
            r[20] = 'B';
        }
        rows.push(r);
    }
    rows.push(vec!['#'; 24]);
    for &(x, y, c) in cells {
        rows[y][x] = c;
    }
    json!({ "id": "launch-lab", "name": "Launch lab", "author": "test", "mode": "ctf", "gravity": 11, "tiles": rows.iter().map(|r| r.iter().collect::<String>()).collect::<Vec<_>>() })
}
/// ball i's jumps spent by real presses on the floor at x 5.5, clear of every pad (the ground jump held 20 ticks, then `air` fresh presses of up,
/// 3 ticks held of every 8), then put at (x, y) moving (vx, vy) (place keeps its jump state). Returns the jumps made
/// (ground, air) so a test can check they were spent
fn spend_at(room: &mut Room, i: usize, air: usize, at: (f64, f64, f64, f64)) -> (u64, u64) {
    place(room, i, 5.5, FLOOR - R - 0.001, 0.0, 0.0);
    for _ in 0..30 {
        room.players[i].keys = 0;
        room.step();
    }
    let c0 = room.grav.as_ref().unwrap().counts;
    for k in 0..(24 + air * 8) {
        room.players[i].keys = if k < 20 || (k >= 24 && k % 8 < 3) { KEY_UP } else { 0 };
        room.step();
    }
    room.players[i].keys = 0;
    room.step();
    let c = room.grav.as_ref().unwrap().counts;
    place(room, i, at.0, at.1, at.2, at.3);
    (c[0] - c0[0], c[1] - c0[1])
}
thread_local! {
    /// the clip's path (TB_CLIP): the ball's place, its keys and its air jumps every tick while Some
    static CLIP: std::cell::RefCell<Option<Vec<String>>> = const { std::cell::RefCell::new(None) };
}
fn tick(room: &mut Room) {
    room.step();
    CLIP.with(|c| {
        if let Some(v) = c.borrow_mut().as_mut() {
            let b = room.sim.body(room.players[0].h);
            v.push(format!("[{:.3},{:.3},{},{}]", b.px, b.py, room.players[0].keys, air_done(room)));
        }
    });
}
fn air_done(room: &Room) -> u64 {
    room.grav.as_ref().unwrap().counts[1]
}
/// after a launch: no key until the ball rises slower than 1 tile/s (at most 120 ticks: feel 2 keeps the jump, and a
/// press does nothing, while it rises faster than an air jump would send it), then `n` fresh presses of up (3 ticks
/// held of every 8, from 4 ticks on), the air jumps they made
fn jump_again(room: &mut Room, i: usize, n: usize) -> u64 {
    let a0 = air_done(room);
    for _ in 0..120 {
        if room.sim.body(room.players[i].h).vy >= -1.0 {
            break;
        }
        room.players[i].keys = 0;
        tick(room);
    }
    for k in 0..(4 + n * 8) {
        room.players[i].keys = if k >= 4 && (k - 4) % 8 < 3 { KEY_UP } else { 0 };
        tick(room);
    }
    air_done(room) - a0
}

/// a ball with its jumps spent (ground and air jump made) moving up (vy -9) through a boost pad in the air at (12, 20):
/// launched up, then it jumps again: one air jump made with the rule; none with it off (OFF_TRY), with the phys's
/// launchJump false, or launched sideways (vx 8 through the pad). A map of its own count (3 jumps: ground and two air):
/// both air jumps back
#[test]
fn launch_jump_boost_up() {
    let run = |count: Option<i64>, v: (f64, f64), off: bool, phys: Value| {
        let mut map = tall(&[(12, 20, 'o')]);
        if let Some(n) = count {
            map["jumps"] = n.into();
        }
        let air = count.map_or(1, |n| (n - 1) as usize);
        OFF_TRY.with(|c| c.set(off));
        let mut room = room_on(&map, &[1], phys);
        // (just outside the pad's reach, the tick before it touches)
        let (sp, reach) = ((v.0 * v.0 + v.1 * v.1).sqrt(), R + room.phys.boost_radius + 0.05);
        let from = (12.5 - v.0 / sp * reach, 20.5 - v.1 / sp * reach);
        let spent = spend_at(&mut room, 0, air, (from.0, from.1, v.0, v.1));
        let mut boosted = false;
        for _ in 0..3 {
            room.players[0].keys = 0;
            room.events.clear();
            tick(&mut room);
            boosted |= room.events.iter().any(|e| matches!(e, crate::room::Event::Boost { .. }));
        }
        let again = jump_again(&mut room, 0, air + 1);
        OFF_TRY.with(|c| c.set(false));
        (spent, boosted, again)
    };
    let up = run(None, (0.0, -9.0), false, json!({}));
    let up_off = run(None, (0.0, -9.0), true, json!({}));
    let up_preset = run(None, (0.0, -9.0), false, json!({ "launchJump": false }));
    let side = run(None, (8.0, 0.0), false, json!({}));
    let three = run(Some(3), (0.0, -9.0), false, json!({}));
    let three_off = run(Some(3), (0.0, -9.0), true, json!({}));
    eprintln!("LAUNCHJ boost up (spent, boosted, air jumps after) {up:?}, control {up_off:?}, launchJump false {up_preset:?}, sideways {side:?}; map of 3 jumps {three:?}, control {three_off:?}");
    for (r, a) in [(up, 1), (up_off, 0), (up_preset, 0), (side, 0)] {
        assert!(r.0 == (1, 1) && r.1 && r.2 == a, "want spent (1, 1), boosted, {a} air jumps after: {r:?}");
    }
    assert!(three.0 == (1, 2) && three.1 && three.2 == 2, "a map of 3 jumps: both air jumps back: {three:?}");
    assert!(three_off.0 == (1, 2) && three_off.1 && three_off.2 == 0, "control: {three_off:?}");
}

/// a ball with its jumps spent falling onto a map bomb on the floor (12, 38) from outside its trigger: blasted up, then
/// one air jump made; the control (OFF_TRY) none. The farming guard: the same ball already inside the bomb's trigger the
/// tick before (resting in it as it fires again, tileRest 0): none; and a ball held in its reach over three firings in a
/// row (pressing up between them) gets its jumps back once, from its way in
#[test]
fn launch_jump_bomb_and_guard() {
    let mut map = tall(&[(12, 38, '@')]);
    map["tileRest"] = json!({ "12,38": 0 });
    let run = |inside: bool, off: bool| {
        OFF_TRY.with(|c| c.set(off));
        let mut room = room_on(&map, &[1], json!({}));
        let y = if inside { 38.5 - 0.3 } else { 38.5 - 1.5 };
        let spent = spend_at(&mut room, 0, 1, (12.5, y, 0.0, 6.0));
        let mut bombs = 0;
        for _ in 0..40 {
            room.players[0].keys = 0;
            room.events.clear();
            room.step();
            if room.events.iter().any(|e| matches!(e, crate::room::Event::Bomb { .. })) {
                bombs += 1;
                break;
            }
        }
        let again = jump_again(&mut room, 0, 2);
        OFF_TRY.with(|c| c.set(false));
        (spent, bombs, again)
    };
    let fall = run(false, false);
    let fall_off = run(false, true);
    let rest = run(true, false);
    eprintln!("LAUNCHJ bomb (spent, bombs, air jumps after): fall onto {fall:?}, control {fall_off:?}, inside the trigger before {rest:?}");
    assert!(fall.0 == (1, 1) && fall.1 == 1 && fall.2 == 1, "falling onto it: one air jump after: {fall:?}");
    assert!(fall_off.0 == (1, 1) && fall_off.1 == 1 && fall_off.2 == 0, "control: none: {fall_off:?}");
    assert!(rest.0 == (1, 1) && rest.1 == 1 && rest.2 == 0, "inside its trigger the tick before: none: {rest:?}");
}

/// a Rolling Bomb going off below another ball whose jumps are spent (P1 at (12.5, 30.5), P0 holding it 1.5 tiles
/// below): P1 thrown up, then one air jump made with the rule, none with it off (OFF_TRY); the holder is not pushed
#[test]
fn launch_jump_rolling_bomb() {
    let map = tall(&[]);
    for off in [false, true] {
        OFF_TRY.with(|c| c.set(off));
        let mut room = room_on(&map, &[1, 2], json!({}));
        let spent = spend_at(&mut room, 1, 1, (12.5, 30.5, 0.0, 0.0));
        place(&mut room, 0, 12.5, 32.0, 0.0, 0.0);
        room.players[0].pu[PU_BLAST] = room.tick + 600;
        room.blast(0);
        let thrown = room.sim.body(room.players[1].h).vy;
        let held = room.sim.body(room.players[0].h).vy;
        let again = jump_again(&mut room, 1, 2);
        OFF_TRY.with(|c| c.set(false));
        eprintln!("LAUNCHJ rolling bomb off={off}: spent {spent:?}, thrown vy {thrown:.2}, holder vy {held:.2}, air jumps after {again}");
        assert_eq!(spent, (1, 1));
        assert!(thrown < -1.0, "P1 thrown up: {thrown}");
        assert!(held.abs() < 1e-9, "the holder not pushed: {held}");
        assert_eq!(again, if off { 0 } else { 1 }, "off={off}");
    }
}

/// the page's predictor put back `lag` ticks before every tick and replayed against the Room, through a launch up a
/// boost pad then an air jump; the page guesses the pad as client.ts does (the Room's velocity after the boost, set on
/// its tick) and gives its jumps back by the rule (`restore`; false: the control, a page that does not). Returns the
/// furthest end off (tiles), the ticks whose jump state differs from the Room's, and the ticks from the launch to the
/// press (a lag over that replays both, so the control's ball goes elsewhere)
fn pred_far(lag: usize, restore: bool) -> (f64, usize, usize) {
    let map = tall(&[(12, 20, 'o')]);
    let mut room = room_on(&map, &[1], json!({}));
    let reach = R + room.phys.boost_radius + 0.05;
    spend_at(&mut room, 0, 1, (12.5, 20.5 + reach, 0.0, -9.0));
    let id = room.players[0].id;
    // (an air jump after the launch: a fresh press, 3 ticks held, once the ball rises slower than 1 tile/s; the keys
    // are recorded per tick here and replayed on the page)
    let mut keys_at = vec![0u32; 1];
    let mut pressed_at: Option<usize> = None;
    let snap = |r: &Room| {
        let b = r.sim.body(r.players[0].h);
        let mut j = vec![];
        jump_out(&r.players[0].gj.jump, &mut j);
        (r.tick, [b.px, b.py, b.angle, b.vx, b.vy, b.w], j)
    };
    let mut want = vec![snap(&room)];
    let mut boost_at = vec![];
    for k in 1..=240 {
        if pressed_at.is_none() && !boost_at.is_empty() && room.sim.body(room.players[0].h).vy >= -1.0 {
            pressed_at = Some(k);
        }
        let key = if pressed_at.is_some_and(|p| k < p + 3) { KEY_UP } else { 0 };
        keys_at.push(key);
        room.players[0].keys = key;
        room.events.clear();
        room.step();
        if room.events.iter().any(|e| matches!(e, crate::room::Event::Boost { .. })) {
            boost_at.push(k);
        }
        want.push(snap(&room));
    }
    assert_eq!(boost_at.len(), 1, "one launch: {boost_at:?}");
    assert!(pressed_at.is_some(), "never near the top");
    let keys = |k: usize| keys_at[k];
    let base: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": {} } }));
    let mut p = Pred::open(&map, &base);
    p.ball(id, 1);
    let mut far: f64 = 0.0;
    let mut jump_off = 0;
    for t in 1..want.len() {
        let k0 = t.saturating_sub(lag).max(1);
        let st = &want[k0 - 1];
        let v = st.1;
        p.set(id, true, v[0], v[1], v[2], v[3], v[4], v[5]);
        p.jump(id, &st.2);
        for k in k0..=t {
            p.keys(id, keys(k), 0);
            p.step(want[k].0, PHASE_PLAYING);
            if boost_at.contains(&k) {
                // (the page's boost guess: the pad's velocity on that tick, and launch-jump's jumps back)
                let w = want[k].1;
                let h = p.room.players[0].h;
                p.room.sim.set_velocity(h, w[3], w[4]);
                if restore {
                    p.room.players[0].gj.jump.give_air();
                }
            }
        }
        let b = p.room.sim.body(p.room.players[0].h);
        far = far.max((b.px - want[t].1[0]).hypot(b.py - want[t].1[1]));
        let mut j = vec![];
        jump_out(&p.room.players[0].gj.jump, &mut j);
        jump_off += usize::from(j != want[t].2);
    }
    (far, jump_off, pressed_at.unwrap() - boost_at[0])
}

#[test]
fn launch_jump_predictor_agrees() {
    let gap = pred_far(0, true).2;
    for lag in [0, 2, 5, gap + 2] {
        let f = pred_far(lag, true);
        let c = pred_far(lag, false);
        eprintln!("LAUNCHJ predictor lag {lag} (launch to press {gap} ticks): off by {:.6} tiles, jump state off on {} ticks; control (no jumps back on the page) {:.3} tiles, {} ticks", f.0, f.1, c.0, c.1);
        assert!(f.0 < 1e-6 && f.1 == 0, "lag {lag}: {f:?}");
        if lag > 0 {
            assert!(c.1 > 0, "lag {lag}: the control's jump state never differed: {c:?}");
        }
        if lag > gap {
            assert!(c.0 > 0.1, "lag {lag}: the control's ball went where the Room's did: {c:?}");
        }
    }
}

/// the clip page's paths (TB_CLIP=1: CLIP lines): the boost-up case, rule off then on, from the tick after the jumps are
/// spent: the ball's place, keys and air jumps made, every tick
#[test]
fn launch_jump_clip() {
    if std::env::var("TB_CLIP").is_err() {
        return;
    }
    let map = tall(&[(12, 20, 'o')]);
    for off in [true, false] {
        OFF_TRY.with(|c| c.set(off));
        let mut room = room_on(&map, &[1], json!({}));
        let reach = R + room.phys.boost_radius + 0.05;
        spend_at(&mut room, 0, 1, (12.5, 20.5 + reach, 0.0, -9.0));
        CLIP.with(|c| *c.borrow_mut() = Some(vec![]));
        for _ in 0..3 {
            room.players[0].keys = 0;
            tick(&mut room);
        }
        jump_again(&mut room, 0, 2);
        for _ in 0..40 {
            room.players[0].keys = 0;
            tick(&mut room);
        }
        let v = CLIP.with(|c| c.borrow_mut().take()).unwrap();
        OFF_TRY.with(|c| c.set(false));
        eprintln!("CLIP jump {} [{}]", if off { "before" } else { "after" }, v.join(","));
    }
}
