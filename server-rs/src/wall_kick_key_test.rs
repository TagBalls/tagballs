//! wall-kick-key's tests (room-14c, gravity feel 8; tests only, a child of predict_grav.rs): a wall kick only with the
//! key toward the wall held within GRACE ticks before the jump's press or on it, else an ordinary jump straight up
//! (walljump.rs, gravity.rs); the control (KICK_KEY_OFF_TRY: feel 5's kick whatever the keys); the other reading
//! (KICK_AT_PRESS_TRY: the key on the press tick only, as first built); chimney climbs; the page's predictor against the
//! Room. WK8 lines print the numbers (`cargo test wall_kick_key -- --nocapture`).
use crate::room::predict::Pred;
use crate::room::walljump::feel5_tests::{climb, kicks, place, run_wall, wall_lab};
use crate::room::walljump::{KICK_AT_PRESS_TRY, KICK_KEY_OFF_TRY};
use crate::room::{base, Room, PHASE_PLAYING};
use crate::sim::{KEY_LEFT, KEY_RIGHT, KEY_UP};
use serde_json::{json, Value};

const MODES: [&str; 3] = ["in", "none", "away"];
const R: f64 = 0.475;

/// feel 8: in the air beside a wall touched within GRACE, the key in kicks (as feel 7, to the bit: feel 5's kick, 6 and 7
/// between change nothing here); no key and the key away jump straight up instead (no kick, an air jump: rising, no
/// speed away from the wall from the press). Control (KICK_KEY_OFF_TRY): feel 8 kicks whatever the keys, as feel 7
#[test]
fn wall_kick_key_only_with_the_key_in() {
    for &v in &[3.0, 6.25] {
        for &vy0 in &[-4.0, 0.0, 6.0] {
            for d in [1i64, 3, 5] {
                let f7: Vec<_> = (0..3).map(|m| run_wall(7, "plain", m, v, vy0, d, false)).collect();
                let f8: Vec<_> = (0..3).map(|m| run_wall(8, "plain", m, v, vy0, d, false)).collect();
                KICK_KEY_OFF_TRY.with(|c| c.set(true));
                let off: Vec<_> = (0..3).map(|m| run_wall(8, "plain", m, v, vy0, d, false)).collect();
                KICK_KEY_OFF_TRY.with(|c| c.set(false));
                eprintln!("WK8 v{v} vy{vy0} d{d}: feel 8 in/none/away kick {}/{}/{} vx {:.2}/{:.2}/{:.2} vy {:.2}/{:.2}/{:.2} rise {:.2}/{:.2}/{:.2}; feel 7 vx {:.2}/{:.2}/{:.2}", f8[0].kick, f8[1].kick, f8[2].kick, f8[0].vx, f8[1].vx, f8[2].vx, f8[0].vy, f8[1].vy, f8[2].vy, f8[0].rise, f8[1].rise, f8[2].rise, f7[0].vx, f7[1].vx, f7[2].vx);
                for m in 0..3 {
                    let (a, b, c) = (f7[m], f8[m], off[m]);
                    if a.age < 0 || a.age > 5 {
                        continue;
                    }
                    assert!(c.kick == a.kick && c.vx.to_bits() == a.vx.to_bits() && c.vy.to_bits() == a.vy.to_bits(), "control {} v{v} vy{vy0} d{d}: {c:?} vs feel 7 {a:?}", MODES[m]);
                    if m == 0 {
                        assert!(b.kick && b.vx.to_bits() == a.vx.to_bits() && b.vy.to_bits() == a.vy.to_bits(), "key in v{v} vy{vy0} d{d}: {b:?} vs {a:?}");
                    } else {
                        // (straight up: rising from the press, and none of the kick's speed away from the wall, which feel 7
                        // gives this same press; a fast arrival's own rebound off the wall is kept)
                        assert!(a.kick && !b.kick, "{} v{v} vy{vy0} d{d}: no kick {b:?} (feel 7 {a:?})", MODES[m]);
                        assert!(b.vy < -1.0 && b.rise > 1.0 && b.vx > a.vx + 2.0, "{} v{v} vy{vy0} d{d}: straight up (an air jump, no kick away) {b:?} vs feel 7 {a:?}", MODES[m]);
                    }
                }
            }
        }
    }
}

/// chimneys (walljump.rs climb). Style 2 holds the key into the wall it kicks off on the press tick (and 12 ticks after,
/// then toward the other): feel 8 climbs as feel 7, to the tick. Style 0 holds the key toward the wall it is going to, so
/// into each wall as it arrives and toward the next one from the press tick: feel 8 kicks (the key was in within the
/// grace) and climbs; the press-tick reading (KICK_AT_PRESS_TRY) makes no kick. Style 1 (no keys once at the first
/// wall): no kick; the control climbs as feel 7
#[test]
fn wall_kick_key_chimneys() {
    for inner in [2usize, 3, 4] {
        for d in [1i64, 2, 3] {
            let (a, b) = (climb(7, inner, 2, d, false), climb(8, inner, 2, d, false));
            eprintln!("WK8 chimney w{inner} d{d} key into the wall on the press: feel 7 {a:?}, feel 8 {b:?}");
            assert_eq!(a, b, "key into the wall on the press, w{inner} d{d}");
            assert!(b.2 > 0 && b.1 > 0, "climbs w{inner} d{d}: {b:?}");
        }
    }
    for inner in [3usize, 4] {
        for d in [1i64, 2] {
            let (a, b) = (climb(7, inner, 0, d, false), climb(8, inner, 0, d, false));
            KICK_AT_PRESS_TRY.with(|c| c.set(true));
            let p = climb(8, inner, 0, d, false);
            KICK_AT_PRESS_TRY.with(|c| c.set(false));
            eprintln!("WK8 chimney style 0 w{inner} d{d}: feel 7 {a:?}, feel 8 {b:?}, key on the press only {p:?}");
            assert!(b.2 > 0 && b.1 > 0, "style 0 kicks and climbs, w{inner} d{d}: {b:?}");
            assert_eq!(p.2, 0, "style 0, key on the press only: no kick, w{inner} d{d}");
        }
    }
    for inner in [3usize, 4] {
        for d in [1i64, 2] {
            let (a, b) = (climb(7, inner, 1, d, false), climb(8, inner, 1, d, false));
            KICK_KEY_OFF_TRY.with(|c| c.set(true));
            let c = climb(8, inner, 1, d, false);
            KICK_KEY_OFF_TRY.with(|c| c.set(false));
            eprintln!("WK8 chimney style 1 w{inner} d{d}: feel 7 {a:?}, feel 8 {b:?}, control {c:?}");
            assert_eq!(b.2, 0, "style 1: no kick, w{inner} d{d}");
            assert_eq!(a, c, "style 1: the control climbs as feel 7, w{inner} d{d}");
            assert!(c.2 > 0, "control kicks w{inner} d{d}");
        }
    }
}

/// the wall lab (walljump.rs feel5_tests): a ball sent at the right wall at 3 tiles/s from 0.25 tiles off it in the air
/// (y 20), holding `before` until `from` ticks after the first tick touching the wall and `at` from then on; up pressed
/// 4 ticks after that first touch, held 15. (kicked on the press tick, vx, vy then, height gained)
fn run_switch(feel: u32, before: u32, at: u32, from: i64) -> (bool, f64, f64, f64) {
    let (mut room, i) = wall_lab(feel, "plain");
    let h = room.players[i].h;
    let face = 29.0;
    place(&mut room, i, face - R - 0.25, 20.0, 3.0, 0.0);
    let (mut first, mut press) = (-1i64, -1i64);
    let mut out = (false, 0.0, 0.0, 0.0);
    let (mut y_at, mut miny) = (0.0, f64::MAX);
    for t in 0..140i64 {
        if first >= 0 && press < 0 && t == first + 4 {
            press = t;
            y_at = room.sim.body(h).py;
        }
        let side = if first >= 0 && t >= first + from { at } else { before };
        let up = press >= 0 && t < press + 15;
        let k0 = kicks(&room);
        room.players[i].keys = side | if up { KEY_UP } else { 0 };
        room.step();
        let b = room.sim.body(h);
        if first < 0 && (room.wall_side_of(h) > 0.0 || face - b.px < R + 0.01) {
            first = t;
        }
        if t == press {
            out = (kicks(&room) > k0, b.vx, b.vy, 0.0);
        }
        if press >= 0 {
            miny = miny.min(b.py);
        }
    }
    assert!(press >= 0, "reached the wall");
    out.3 = y_at - miny;
    out
}

/// feel 8 reads the key toward the wall over the grace before the press (the touch is seen by the input the tick after
/// it, or the tick after; up is pressed 4 ticks after that first touch): into the wall then away (or none) on the press tick kicks, as does letting go
/// a tick before; into the wall only until it is reached, then no key while touching it, or no key at all, is an
/// ordinary jump. Feel 7 kicks in every case; the press-tick reading (KICK_AT_PRESS_TRY) only with the key in on the press
#[test]
fn wall_kick_key_switch_at_the_press() {
    let cases: [(&str, u32, u32, i64, bool, bool); 6] = [
        ("in all along", KEY_RIGHT, KEY_RIGHT, 0, true, true),
        ("in, away on the press", KEY_RIGHT, KEY_LEFT, 4, true, false),
        ("in, none on the press", KEY_RIGHT, 0, 4, true, false),
        ("in, let go a tick before", KEY_RIGHT, 0, 3, true, false),
        ("in until it touches, then none", KEY_RIGHT, 0, 1, false, false),
        ("none all along", 0, 0, 0, false, false),
    ];
    for (name, before, at, from, want8, want_press) in cases {
        let f7 = run_switch(7, before, at, from);
        let f8 = run_switch(8, before, at, from);
        KICK_AT_PRESS_TRY.with(|c| c.set(true));
        let fp = run_switch(8, before, at, from);
        KICK_AT_PRESS_TRY.with(|c| c.set(false));
        eprintln!("WK8 switch {name}: feel 7 {f7:?}; feel 8 {f8:?}; key on the press only {fp:?}");
        assert!(f7.0, "{name}: feel 7 kicks: {f7:?}");
        assert_eq!(f8.0, want8, "{name}: feel 8 kick {want8}: {f8:?}");
        assert_eq!(fp.0, want_press, "{name}: key on the press only, kick {want_press}: {fp:?}");
        if want8 {
            assert!(f8.1.to_bits() == f7.1.to_bits() && f8.2.to_bits() == f7.2.to_bits(), "{name}: the same kick as feel 7: {f8:?} vs {f7:?}");
        } else {
            assert!(f8.2 < -1.0 && f8.3 > 1.0 && f8.1 > f7.1 + 2.0, "{name}: straight up (an air jump, none of the kick's speed away): {f8:?} vs {f7:?}");
        }
    }
}

/// the clip page's small gravity box (16 by 14): a ball sent at its right wall in the air, up pressed 2 ticks after it
/// first touches the wall, held 15. Scenes (`kind`): 0 no side key at all; 1 Right held into the wall until 4 ticks
/// after the press; 2 Right until the press, Left from the press for 10 ticks. The base, the Room's state every tick
/// (tick, body, jump state, footing), the keys every tick, the kicks, the press tick, the ball's id
type Snap = (u32, [f64; 6], Vec<f64>, (bool, bool, f64));
fn wall_scene(feel: u32, kind: u8) -> (Value, Value, Vec<Snap>, Vec<u32>, u64, i64, u8) {
    let rows: Vec<String> = (0..14).map(|y| if y == 0 || y == 13 { "#".repeat(16) } else if y == 12 { "#.rb...........#".to_string() } else { "#..............#".to_string() }).collect();
    let map = json!({ "id": "wk8-clip", "name": "Wall kick", "author": "test", "mode": "ctf", "gravity": 11, "tiles": rows });
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": {} } }));
    b["phys"]["gravityFeel"] = feel.into();
    b["players"] = json!([{ "name": "A", "team": 1 }]);
    let mut room = Room::from_map(&map, &b, &[1]).expect("map engine");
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
    let h = room.players[0].h;
    let id = room.players[0].id;
    let face = 15.0;
    place(&mut room, 0, face - R - 3.0, 7.0, 4.5, -2.0);
    let snap = |r: &Room| -> Snap {
        let bd = r.sim.body(r.players[0].h);
        let mut j = vec![];
        super::jump_out(&r.players[0].gj.jump, &mut j);
        let f = super::footing_of(r, r.players[0].h, &[id]);
        (r.tick, [bd.px, bd.py, bd.angle, bd.vx, bd.vy, bd.w], j, (f.0, f.1, f.4))
    };
    let (mut first, mut press) = (-1i64, -1i64);
    let k0 = kicks(&room);
    let mut want = vec![snap(&room)];
    let mut keys = vec![0u32];
    for t in 0..170i64 {
        if first >= 0 && press < 0 && t == first + 2 {
            press = t;
        }
        let side = match kind {
            0 => 0,
            1 => if press < 0 || t < press + 4 { KEY_RIGHT } else { 0 },
            _ => if press < 0 { KEY_RIGHT } else if t < press + 10 { KEY_LEFT } else { 0 },
        };
        let up = press >= 0 && t < press + 15;
        let k = side | if up { KEY_UP } else { 0 };
        keys.push(k);
        room.players[0].keys = k;
        room.step();
        let bd = room.sim.body(h);
        if first < 0 && (room.wall_side_of(h) > 0.0 || face - bd.px < R + 0.01) {
            first = t;
        }
        want.push(snap(&room));
    }
    let n = kicks(&room) - k0;
    (map, b, want, keys, n, press, id)
}

/// a wall scene's Room run replayed by the page's predictor (the same Rust code, told feel `pf`) put back `lag` ticks
/// before every tick; furthest end off (tiles)
fn pred_far(kind: u8, lag: usize, rf: u32, pf: u32) -> (f64, u64) {
    let (map, b, want, keys, kicks, _, id) = wall_scene(rf, kind);
    let mut pb = b.clone();
    pb["phys"]["gravityFeel"] = pf.into();
    let mut p = Pred::open(&map, &pb);
    p.ball(id, 1);
    let mut far: f64 = 0.0;
    for t in 1..want.len() {
        let k0 = if t == 1 { 1 } else { t.saturating_sub(lag).max(2) };
        let st = &want[k0 - 1];
        let v = st.1;
        p.set(id, true, v[0], v[1], v[2], v[3], v[4], v[5]);
        p.jump(id, &st.2);
        p.ground_hint(id, k0 > 1, st.3 .0, st.3 .1, st.3 .2);
        for k in k0..=t {
            p.keys(id, keys[k], 0);
            p.step(want[k].0, PHASE_PLAYING);
        }
        let bd = p.room.sim.body(p.room.players[0].h);
        far = far.max((bd.px - want[t].1[0]).hypot(bd.py - want[t].1[1]));
    }
    (far, kicks)
}

/// the page's predictor against the Room through the three wall scenes at lags 0, 2 and 5: feel 8 no further off than
/// the same scene at feel 7 (room and page both); the control (a page told feel 7 on a feel 8 room) is off where they
/// differ, the scene with no side key (feel 7 kicks, feel 8 jumps straight up)
#[test]
fn wall_kick_key_predictor_agrees() {
    for kind in [0u8, 1, 2] {
        for lag in [0, 2, 5] {
            let (f, kicks) = pred_far(kind, lag, 8, 8);
            let (c, _) = pred_far(kind, lag, 8, 7);
            let (f7, kicks7) = pred_far(kind, lag, 7, 7);
            eprintln!("WK8 predictor scene {kind} lag {lag}: kicks {kicks} (feel 7 {kicks7}); off by {f:.6} tiles; control (told feel 7) {c:.3}; feel 7 room and page {f7:.6}");
            assert_eq!(kicks, if kind == 0 { 0 } else { 1 }, "scene {kind}");
            assert_eq!(kicks7, 1, "scene {kind} at feel 7");
            assert!(f <= f7 + 1e-6, "scene {kind} lag {lag}: {f} vs feel 7's own {f7}");
            if kind == 0 {
                assert!(c > f7 + 0.05, "scene {kind} lag {lag}: the control saw nothing: {c} vs {f7}");
            }
        }
    }
}

/// the clip page's games (TB_CLIP=1: FRAMES lines, pack.ts's frames.json): the three wall scenes before (feel 7) and
/// after (feel 8), and the press-tick reading (KICK_AT_PRESS_TRY) for the third
#[test]
fn wall_kick_key_clip() {
    if std::env::var("TB_CLIP").is_err() {
        return;
    }
    for (scene, kind) in [("none", 0u8), ("in", 1), ("switch", 2)] {
        for (name, feel, press_only) in [("before", 7u32, false), ("after", 8, false), ("press-only", 8, true)] {
            if press_only && kind != 2 {
                continue;
            }
            KICK_AT_PRESS_TRY.with(|c| c.set(press_only));
            let (map, _, want, _, kicks, press, _) = wall_scene(feel, kind);
            KICK_AT_PRESS_TRY.with(|c| c.set(false));
            let fr: Vec<String> = want.iter().skip(1).enumerate().map(|(t, w)| format!("[{t},[[1,1,{:.4},{:.4},{:.4},{:.4},true]]]", w.1[0], w.1[1], w.1[3], w.1[4])).collect();
            eprintln!("\nFRAMES wall-{scene}-{name} kicks {kicks} press {press} {{\"map\":{},\"frames\":[{}]}}", map, fr.join(","));
        }
    }
}
