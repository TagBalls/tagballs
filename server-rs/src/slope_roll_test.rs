use crate::room::ball_stand_test::place;
use crate::room::gravfeel::SLOPE_TRY;
use crate::room::{base, Room, PHASE_PLAYING};
use serde_json::{json, Value};

const R: f64 = 0.475;
const W: usize = 64;
const H: usize = 52;

fn slope_map() -> Value {
    let mut rows: Vec<Vec<char>> = (0..H).map(|y| (0..W).map(|x| if y == 0 || y == H - 1 || x == 0 || x == W - 1 { '#' } else { '.' }).collect()).collect();
    for y in 1..H - 1 {
        for x in 1..W - 1 {
            if x + 1 < y && x < 50 {
                rows[y][x] = '#';
            } else if x + 1 == y && (2..50).contains(&x) {
                rows[y][x] = '1';
            }
        }
    }
    rows[50][55] = 'r';
    rows[50][58] = 'b';
    rows[50][60] = 'R';
    rows[50][62] = 'B';
    json!({ "id": "slope-lab", "name": "Slope lab", "author": "test", "mode": "ctf", "gravity": 11, "tiles": rows.iter().map(|r| r.iter().collect::<String>()).collect::<Vec<_>>() })
}
fn room_at(feel: u32) -> Room {
    room_style(feel, "")
}
/// the slope lab in a gravity style ("" the usual, "nimble", "box")
fn room_style(feel: u32, style: &str) -> Room {
    let mut map = slope_map();
    if !style.is_empty() {
        map["gravityStyle"] = style.into();
    }
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": {} } }));
    b["players"] = json!([{ "name": "A", "team": 1 }]);
    b["phys"]["gravityFeel"] = feel.into();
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
    room
}
/// speed (tiles/s) at ticks 0, 10, .., 120 after a release at the slope's X = 4 with speed v0 along it, no key; and the
/// ticks the speed fell while on the slope (seams or brakes)
pub(crate) fn trace(feel: u32, try_: u8, v0: f64) -> (Vec<f64>, u32) {
    SLOPE_TRY.with(|c| c.set(try_));
    let mut room = room_at(feel);
    let s = std::f64::consts::FRAC_1_SQRT_2;
    let x = 4.0;
    place(&mut room, 0, x + R * s + 0.001, x + 1.0 - R * s - 0.001, v0 * s, v0 * s);
    let h = room.players[0].h;
    let mut out = vec![];
    let mut falls = 0;
    let mut last = v0;
    for t in 0..=120 {
        if t % 10 == 0 {
            let b = room.sim.body(h);
            out.push(b.vx.hypot(b.vy));
        }
        room.players[0].keys = 0;
        room.step();
        let b = room.sim.body(h);
        let sp = b.vx.hypot(b.vy);
        if t > 2 && b.px < 48.0 && sp < last - 1e-6 {
            falls += 1;
        }
        last = sp;
    }
    SLOPE_TRY.with(|c| c.set(0));
    (out, falls)
}
/// plain physics: a frictionless slide down 45 degrees under linear damping d (gravityDamping), from v0
fn plain(v0: f64, d: f64) -> Vec<f64> {
    let a = 11.0 * std::f64::consts::FRAC_1_SQRT_2;
    (0..=12).map(|k| { let t = k as f64 / 6.0; (a / d) * (1.0 - (-d * t).exp()) + v0 * (-d * t).exp() }).collect()
}
fn row(v: &[f64]) -> String {
    v.iter().map(|x| format!("{x:5.2}")).collect::<Vec<_>>().join(" ")
}

#[test]
fn slope_roll_measure() {
    let d = room_at(9).grav.as_ref().unwrap().base_damping();
    for v0 in [0.0, 6.0] {
        eprintln!("SLOPE v0 {v0}: t(s)          {}", row(&(0..=12).map(|k| k as f64 / 6.0).collect::<Vec<_>>()));
        eprintln!("SLOPE v0 {v0}: plain (d {d})  {}", row(&plain(v0, d)));
        for (name, feel, t) in [("feel 1", 1, 0u8), ("feel 8 before", 8, 0), ("feel 9", 9, 0), ("9 brake kept", 9, 1), ("9 spin kept", 9, 2), ("9 both kept", 9, 3)] {
            let (s, falls) = trace(feel, t, v0);
            eprintln!("SLOPE v0 {v0}: {name:14} {} (speed fell on {falls} ticks)", row(&s));
        }
    }
}

/// feel 9 rolls down as a rolling ball does: a solid ball rolling without slipping down 45 degrees speeds up at
/// a = (2/3) g sin45 (its spin takes a third of the work: I = (2/5) m r^2 for a solid ball would give 5/7; Box2D's
/// disc, I = (1/2) m r^2, gives 2/3), less the gravity damping d: v(t) = (a/d)(1 - e^(-dt)), 4.82 tiles/s at 1 s; within
/// 5% of that at 1 s and 2 s, gaining all the way; the control (both parts kept) is feel 8 to the bit; flat ground
/// unchanged (gravfeel's and walljump's tests pin the rest at their feels)
#[test]
fn slope_roll_gains_speed() {
    let d = room_at(9).grav.as_ref().unwrap().base_damping();
    let a = (2.0 / 3.0) * 11.0 * std::f64::consts::FRAC_1_SQRT_2;
    let roll = |t: f64| (a / d) * (1.0 - (-d * t).exp());
    let (f9, _) = trace(9, 0, 0.0);
    let (f8, _) = trace(8, 0, 0.0);
    let (ctl, _) = trace(9, 3, 0.0);
    eprintln!("SLOPE rolling formula at 1 s {:.2}, 2 s {:.2}; feel 9 {:.2}, {:.2}", roll(1.0), roll(2.0), f9[6], f9[12]);
    assert!((f9[6] / roll(1.0) - 1.0).abs() < 0.05, "feel 9 at 1 s {:.2} vs rolling {:.2}", f9[6], roll(1.0));
    assert!((f9[12] / roll(2.0) - 1.0).abs() < 0.05, "feel 9 at 2 s {:.2} vs rolling {:.2}", f9[12], roll(2.0));
    assert!(f9.windows(2).all(|w| w[1] > w[0]), "feel 9 gains speed all the way: {f9:?}");
    assert_eq!(ctl.iter().map(|x| x.to_bits()).collect::<Vec<_>>(), f8.iter().map(|x| x.to_bits()).collect::<Vec<_>>(), "control = feel 8");
    // (flat ground: a roll along the run-out floor, no key, the same at feel 8 and 9)
    let flat = |feel: u32| {
        let mut room = room_at(feel);
        place(&mut room, 0, 52.5, 51.0 - R - 0.001, 5.0, 0.0);
        let h = room.players[0].h;
        let mut v = vec![];
        for _ in 0..60 {
            room.players[0].keys = 0;
            room.step();
            let b = room.sim.body(h);
            v.push((b.px.to_bits(), b.vx.to_bits()));
        }
        v
    };
    assert_eq!(flat(8), flat(9), "flat ground unchanged");
}

/// the clip page's paths (TB_CLIP=1: CLIP lines): released at rest near the top, and arriving up the slope at 8 tiles/s
/// near its foot; feel 8 (before), feel 9 (rolling, as built) and the brake kept going up only (SLOPE_TRY 4): the
/// ball's place and speed every 2 ticks for 3 s. (The frictionless slide is the formula, drawn by the page.)
#[test]
fn slope_roll_clip() {
    if std::env::var("TB_CLIP").is_err() {
        return;
    }
    let s = std::f64::consts::FRAC_1_SQRT_2;
    for (case, x, v0) in [("rest", 4.0, 0.0), ("up", 44.0, -8.0)] {
        for (name, feel, t) in [("before", 8, 0u8), ("rolling", 9, 0), ("upbrake", 9, 4)] {
            SLOPE_TRY.with(|c| c.set(t));
            let mut room = room_at(feel);
            place(&mut room, 0, x + R * s + 0.001, x + 1.0 - R * s - 0.001, v0 * s, v0 * s);
            let h = room.players[0].h;
            let mut v = vec![];
            for k in 0..=180 {
                if k % 2 == 0 {
                    let b = room.sim.body(h);
                    v.push(format!("[{:.3},{:.3},{:.2}]", b.px, b.py, b.vx.hypot(b.vy)));
                }
                room.players[0].keys = 0;
                room.step();
            }
            SLOPE_TRY.with(|c| c.set(0));
            eprintln!("CLIP slope {case} {name} [{}]", v.join(","));
        }
    }
}

/// every gravity style: released at rest at X 4, the speed at
/// 1 s; and the slope's foot: the last speed on the slope (X under 49) and the speed one tick after X passes 50.5 (on
/// the flat floor); feel 8, feel 9, and feel 9 with the foot as before (SLOPE_TRY 8, the control). Then a fall into the foot's
/// corner (straight down at 8 tiles/s onto X 50.3): feel 9 the same as the control to the bit, so landings are untouched
fn foot_run(feel: u32, style: &str, try_: u8) -> (f64, f64, f64) {
    SLOPE_TRY.with(|c| c.set(try_));
    let mut room = room_style(feel, style);
    let s = std::f64::consts::FRAC_1_SQRT_2;
    place(&mut room, 0, 4.0 + R * s + 0.001, 5.0 - R * s - 0.001, 0.0, 0.0);
    let h = room.players[0].h;
    let (mut at1, mut before, mut after, mut flat_at) = (0.0, 0.0, 0.0, -1i64);
    for t in 0..900i64 {
        room.players[0].keys = 0;
        room.step();
        let b = room.sim.body(h);
        let sp = b.vx.hypot(b.vy);
        if t == 59 {
            at1 = sp;
        }
        if b.px < 49.0 {
            before = sp;
        }
        if flat_at < 0 && b.px > 50.5 {
            flat_at = t;
        }
        if flat_at >= 0 && t == flat_at + 1 {
            after = sp;
            break;
        }
    }
    SLOPE_TRY.with(|c| c.set(0));
    (at1, before, after)
}
fn fall_run(try_: u8) -> Vec<(u64, u64)> {
    SLOPE_TRY.with(|c| c.set(try_));
    let mut room = room_at(9);
    place(&mut room, 0, 50.3, 46.0, 0.0, 8.0);
    let h = room.players[0].h;
    let mut v = vec![];
    for _ in 0..60 {
        room.players[0].keys = 0;
        room.step();
        let b = room.sim.body(h);
        v.push((b.px.to_bits(), b.py.to_bits()));
    }
    SLOPE_TRY.with(|c| c.set(0));
    v
}
#[test]
fn slope_roll_styles_and_foot() {
    for style in ["", "nimble", "box"] {
        let f8 = foot_run(8, style, 0);
        let f9 = foot_run(9, style, 0);
        let ctl = foot_run(9, style, 8);
        let name = if style.is_empty() { "usual" } else { style };
        eprintln!("FOOT {name}: at 1 s from rest feel 8 {:.2}, feel 9 {:.2}; at the foot (last on the slope, just onto the flat) feel 8 {:.2} -> {:.2}, feel 9 {:.2} -> {:.2}, feel 9 foot as before {:.2} -> {:.2}", f8.0, f9.0, f8.1, f8.2, f9.1, f9.2, ctl.1, ctl.2);
        assert!(f8.0 < 0.5 && f9.0 > 2.0, "{name}: feel 9 rolls from rest: {f8:?} {f9:?}");
        // (the usual style brakes 0.1 tiles/s a tick on flat ground with no key; Nimble and Box brake hard there, so
        // for them the foot is judged against the control)
        if style.is_empty() {
            assert!(f9.2 >= 0.9 * f9.1, "{name}: the foot keeps the speed: {f9:?}");
        }
        assert!(f9.2 > 1.15 * ctl.2, "{name}: the foot keeps more than the control: {f9:?} {ctl:?}");
    }
    assert_eq!(fall_run(0), fall_run(8), "a fall into the foot's corner is not turned");
}

/// a pit lab: flat floor (top at Y 40) left of X 20 and from X 30, the pit between 8 tiles deep; the far floor's lip is
/// the tile corner (30, 40)
fn pit_map() -> Value {
    let mut rows: Vec<Vec<char>> = (0..H).map(|y| (0..W).map(|x| if y == 0 || y == H - 1 || x == 0 || x == W - 1 { '#' } else { '.' }).collect()).collect();
    for y in 40..H - 1 {
        for x in 1..W - 1 {
            if x < 20 || x >= 30 || y >= 48 {
                rows[y][x] = '#';
            }
        }
    }
    rows[39][40] = 'r';
    rows[39][43] = 'b';
    rows[39][46] = 'R';
    rows[39][49] = 'B';
    json!({ "id": "pit-lab", "name": "Pit lab", "author": "test", "mode": "ctf", "gravity": 11, "tiles": rows.iter().map(|r| r.iter().collect::<String>()).collect::<Vec<_>>() })
}
/// a fall onto the far floor's lip: the ball from (x, 38.6) at (2, 3) tiles/s, the keys held (0 none, or Right), 90
/// ticks: its place and speed bits every tick, and whether it ends in the pit
fn lip_run(feel: u32, try_: u8, x: f64, keys: u32) -> (Vec<[u64; 4]>, bool) {
    SLOPE_TRY.with(|c| c.set(try_));
    let map = pit_map();
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": {} } }));
    b["players"] = json!([{ "name": "A", "team": 1 }]);
    b["phys"]["gravityFeel"] = feel.into();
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
    place(&mut room, 0, x, 38.6, 2.0, 3.0);
    let h = room.players[0].h;
    let mut v = vec![];
    for _ in 0..90 {
        room.players[0].keys = keys;
        room.step();
        let b = room.sim.body(h);
        v.push([b.px.to_bits(), b.py.to_bits(), b.vx.to_bits(), b.vy.to_bits()]);
    }
    let b = room.sim.body(h);
    SLOPE_TRY.with(|c| c.set(0));
    (v, b.py > 41.0)
}
#[test]
fn slope_roll_corner_is_not_a_slope() {
    let right = crate::sim::KEY_RIGHT;
    let (mut differ, mut pit8, mut pit9, mut pitc) = (0, 0, 0, 0);
    for keys in [0u32, right] {
        for k in 0..16 {
            let x = 28.6 + k as f64 * 0.05;
            let (f8, p8) = lip_run(8, 0, x, keys);
            let (f9, p9) = lip_run(9, 0, x, keys);
            let (ct, pc) = lip_run(9, 16, x, keys);
            assert_eq!(f9, f8, "keys {keys} x {x:.2}: feel 9 lands on the lip as feel 8");
            differ += (ct != f8) as u32;
            pit8 += p8 as u32;
            pit9 += p9 as u32;
            pitc += pc as u32;
        }
    }
    eprintln!("CORNER 32 landings on the lip: back in the pit feel 8 {pit8}, feel 9 {pit9}, control (corner a slope) {pitc}; control differs from feel 8 on {differ}");
    assert!(differ > 0, "the control (a corner counted as a slope) moves some landings");
}

/// the clip page's games (TB_CLIP=1: FRAMES lines, pack.ts's frames.json): the slope lab, before (feel 8) and after
/// (feel 9); released at rest near the top, and going down it at 6 tiles/s from X 32 to the foot and the floor beyond;
/// 4 s each, the ball every tick
#[test]
fn slope_roll_frames() {
    if std::env::var("TB_CLIP").is_err() {
        return;
    }
    let s = std::f64::consts::FRAC_1_SQRT_2;
    for (case, x, v0) in [("rest", 4.0, 0.0), ("down", 32.0, 6.0)] {
        for (name, feel) in [("before", 8u32), ("after", 9)] {
            let mut room = room_at(feel);
            place(&mut room, 0, x + R * s + 0.001, x + 1.0 - R * s - 0.001, v0 * s, v0 * s);
            let h = room.players[0].h;
            let mut fr = vec![];
            let mut top = 0.0f64;
            for t in 0..240 {
                room.players[0].keys = 0;
                room.step();
                let b = room.sim.body(h);
                top = top.max(b.vx.hypot(b.vy));
                fr.push(format!("[{t},[[1,1,{:.4},{:.4},{:.4},{:.4},true]]]", b.px, b.py, b.vx, b.vy));
            }
            let b = room.sim.body(h);
            eprintln!("\nFRAMES slope-{case}-{name} top {top:.2} end {:.2} at {:.1} {{\"map\":{},\"frames\":[{}]}}", b.vx.hypot(b.vy), b.px, slope_map(), fr.join(","));
        }
    }
    // (the pit lab's lip: the first landing of slope_roll_corner_is_not_a_slope's sweep that feel 8 keeps on the floor and
    // the first build (a corner counted as a slope, SLOPE_TRY 16) drops back into the pit; before, first build, after)
    let right = crate::sim::KEY_RIGHT;
    let pick = [0u32, right].into_iter().flat_map(|k| (0..16).map(move |i| (k, 28.6 + i as f64 * 0.05))).find(|&(k, x)| !lip_run(8, 0, x, k).1 && lip_run(9, 16, x, k).1);
    let Some((keys, x)) = pick else { return };
    for (name, feel, t) in [("before", 8u32, 0u8), ("first", 9, 16), ("after", 9, 0)] {
        let (v, _) = lip_run(feel, t, x, keys);
        let fr: Vec<String> = v.iter().enumerate().map(|(i, b)| format!("[{i},[[1,1,{:.4},{:.4},{:.4},{:.4},true]]]", f64::from_bits(b[0]), f64::from_bits(b[1]), f64::from_bits(b[2]), f64::from_bits(b[3]))).collect();
        let e = v.last().unwrap();
        eprintln!("\nFRAMES slope-lip-{name} x {x:.2} keys {keys} end at {:.2},{:.2} {{\"map\":{},\"frames\":[{}]}}", f64::from_bits(e[0]), f64::from_bits(e[1]), pit_map(), fr.join(","));
    }
}
