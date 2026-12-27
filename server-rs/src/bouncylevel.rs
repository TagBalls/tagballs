//! bouncy-level's lab and tests: a ball between two facing walls whose
//! bounces multiply to over 1 (bouncy and bouncy, bouncy and rubber) gained on every round trip up to the bouncy wall's
//! exit cap and rattled there for ever. Each probe runs on a room whose phys says bouncyLevel 0 (a page's predictor on a
//! server from before: the old way) or not (a server's room: the rule on).

#[cfg(test)]
pub(crate) mod tests {
    use super::super::predict::Pred;
    use super::super::softbounce::{tests::R, LEVEL_NO_BACK, STREAK};
    use super::super::{base, js_hypot, Room, PHASE_PLAYING};
    use crate::sim::{KEY_LEFT, KEY_RIGHT, KEY_UP};
    use serde_json::{json, Value};

    /// a 24 by 16 box of plain walls; column `a` and column `b` (rows 1 to 14) made of `ma` and `mb` (bouncy, rubber,
    /// plain); `vertical`: rows instead (a floor and a ceiling, columns 1 to 22); gravity 11 or none
    pub(crate) fn pocket(ma: &str, mb: &str, a: usize, b: usize, gravity: bool, vertical: bool) -> Value {
        let mut rows: Vec<Vec<char>> = (0..16).map(|y| (0..24).map(|x| if x == 0 || y == 0 || x == 23 || y == 15 { '#' } else { '.' }).collect()).collect();
        rows[1][1] = 'r';
        rows[1][2] = 'b';
        let mut wm = serde_json::Map::new();
        let span: Vec<usize> = if vertical { (1..23).collect() } else { (1..15).collect() };
        for (col, m) in [(a, ma), (b, mb)] {
            for &k in &span {
                let (x, y) = if vertical { (k, col) } else { (col, k) };
                rows[y][x] = if m == "rubber" { '=' } else { '#' };
                if m == "bouncy" {
                    wm.insert(format!("{x},{y}"), json!("bouncy"));
                }
            }
        }
        let mut map = json!({ "id": "level-lab", "name": "Level lab", "author": "test", "mode": "ctf" });
        if gravity {
            map["gravity"] = json!(11);
        }
        if !wm.is_empty() {
            map["wallMat"] = Value::Object(wm);
        }
        map["tiles"] = json!(rows.iter().map(|r| r.iter().collect::<String>()).collect::<Vec<_>>());
        map
    }
    /// the map's base: a server's (rule on) or with phys.bouncyLevel 0 (the old way)
    pub(crate) fn base_of(map: &Value, on: bool) -> Value {
        base_lv(map, if on { None } else { Some(0) })
    }
    /// the map's base with phys.bouncyLevel `lv`: None a server's (bouncy-box), 1 bouncy-level alone (a page on a 13n
    /// room), 0 off
    pub(crate) fn base_lv(map: &Value, lv: Option<u8>) -> Value {
        let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        if let Some(l) = lv {
            b["phys"]["bouncyLevel"] = json!(l);
        }
        b
    }
    pub(crate) fn room_of(map: &Value, on: bool) -> (Room, usize) {
        let (room, i) = room_lv(map, if on { None } else { Some(0) });
        assert_eq!(room.sim.bouncy_level, on);
        (room, i)
    }
    pub(crate) fn room_lv(map: &Value, lv: Option<u8>) -> (Room, usize) {
        let mut b = base_lv(map, lv);
        b["players"] = json!([{ "name": "A", "team": 1 }]);
        let mut room = Room::from_map(map, &b, &[1]).expect("map engine");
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
        assert_eq!(room.sim.bouncy_level, lv != Some(0));
        assert_eq!(room.sim.bouncy_box, lv.is_none());
        let i = room.players.iter().position(|p| p.name == "A").unwrap();
        (room, i)
    }
    pub(crate) fn place(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
        let h = room.players[i].h;
        room.sim.set_transform(h, x, y, 0.0);
        room.sim.set_velocity(h, vx, vy);
        room.sim.set_angular_velocity(h, 0.0);
        let p = &mut room.players[i];
        (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
    }
    fn speed(room: &Room, i: usize) -> f64 {
        let b = room.sim.body(room.players[i].h);
        js_hypot(b.vx, b.vy)
    }
    /// the verifier's starts (vfy13m_rubber.rs pocket sweep and vfy_bouncy_pocket_control): 9 speeds along the pocket's
    /// axis, 3 keys
    const STARTS: [f64; 9] = [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, -1.0, -2.0];
    /// one run in a pocket (walls at 11 and 12 + gap), started in its middle, `keys` held for 1500 steps: the fastest
    /// in the last 300
    fn pocket_run(map: &Value, on: bool, gap: usize, gravity: bool, vertical: bool, v: f64, keys: u32) -> f64 {
        let (mut room, i) = room_of(map, on);
        let mid = 11.0 + (gap as f64 + 1.0) / 2.0 + 0.5;
        if vertical {
            place(&mut room, i, 8.5, mid, 0.0, v);
        } else {
            place(&mut room, i, mid, if gravity { 14.5 } else { 7.5 }, v, 0.0);
        }
        let mut late = 0.0f64;
        for t in 0..1500 {
            room.players[i].keys = keys;
            room.step();
            if t >= 1200 {
                late = late.max(speed(&room, i));
            }
        }
        late
    }
    /// a pocket's 27 runs: (over 40 tiles/s at the end, over 3 tiles/s, the top late speed)
    fn pocket_rows(ma: &str, mb: &str, gap: usize, gravity: bool, vertical: bool, on: bool) -> (usize, usize, f64) {
        let map = pocket(ma, mb, 11, 12 + gap, gravity, vertical);
        let keys: [u32; 3] = if vertical { [0, KEY_UP, crate::sim::KEY_DOWN] } else { [0, KEY_RIGHT, KEY_LEFT] };
        let (mut f40, mut f3, mut top) = (0, 0, 0.0f64);
        for v in STARTS {
            for k in keys {
                let late = pocket_run(&map, on, gap, gravity, vertical, v, k);
                f40 += (late > 40.0) as usize;
                f3 += (late > 3.0) as usize;
                top = top.max(late);
            }
        }
        (f40, f3, top)
    }

    /// the lab (prints, run by name): every pocket (bouncy|bouncy, rubber|bouncy, bouncy|plain, rubber|rubber), gaps 1 to
    /// 8, top-down and gravity, a gravity floor and ceiling; the rule off, and on with the streak at 60, 120, 300 and
    /// 600 steps: runs over 40 and over 3 tiles/s at the end of 27
    #[test]
    #[ignore]
    fn level_lab() {
        let mut geo: Vec<(&str, &str, usize, bool, bool)> = vec![];
        for (ma, mb) in [("bouncy", "bouncy"), ("rubber", "bouncy"), ("bouncy", "plain"), ("rubber", "rubber")] {
            for gravity in [false, true] {
                for gap in 1..=8 {
                    geo.push((ma, mb, gap, gravity, false));
                }
            }
        }
        for gap in [2usize, 3] {
            for v in [0.0, 3.0, -6.0] {
                let map = pocket("bouncy", "bouncy", 11, 12 + gap, true, true);
                let off = pocket_run(&map, false, gap, true, true, v, 0);
                let on = pocket_run(&map, true, gap, true, true, v, 0);
                eprintln!("lab vertical gravity bouncy|bouncy gap {gap} v {v} no key: late off {off:.2} on {on:.2}");
            }
        }
        for gap in [2usize, 3, 4, 6] {
            geo.push(("bouncy", "bouncy", gap, true, true));
            geo.push(("rubber", "bouncy", gap, true, true));
        }
        for (ma, mb, gap, gravity, vertical) in geo {
            let mut row = vec![];
            let off = pocket_rows(ma, mb, gap, gravity, vertical, false);
            row.push(format!("off {}/{} top {:.1}", off.0, off.1, off.2));
            for t in [60u64, 120, 300, 600] {
                STREAK.with(|o| o.set(t));
                let on = pocket_rows(ma, mb, gap, gravity, vertical, true);
                STREAK.with(|o| o.set(0));
                row.push(format!("T{t} {}/{} top {:.1}", on.0, on.1, on.2));
            }
            eprintln!("lab {ma}|{mb} gap {gap} gravity {gravity} vertical {vertical}: {}", row.join("; "));
        }
    }

    /// the trap is gone: two bouncy walls, and a rubber wall facing a bouncy one, 1 to 4 tiles apart, top-down and with
    /// gravity, the verifier's 27 starts and keys each: no run ends at over 40 tiles/s (the verifier's trap: 50 tiles/s,
    /// the exit cap), and none faster than 3 tiles/s with gravity's floor under it. Control: the rule off traps on
    /// bouncy|bouncy (main's 16 of 108 at gaps 2 and 3) and on rubber|bouncy
    #[test]
    fn level_no_trap() {
        let (mut off_bb, mut off_rb) = (0, 0);
        for (ma, mb) in [("bouncy", "bouncy"), ("rubber", "bouncy")] {
            for gravity in [false, true] {
                for gap in 1..=4 {
                    let on = pocket_rows(ma, mb, gap, gravity, false, true);
                    let off = pocket_rows(ma, mb, gap, gravity, false, false);
                    eprintln!("no-trap {ma}|{mb} gap {gap} gravity {gravity}: on {on:?} off {off:?}");
                    assert_eq!(on.0, 0, "{ma}|{mb} gap {gap} gravity {gravity}: trapped at over 40 tiles/s {on:?}");
                    if ma == "bouncy" {
                        off_bb += off.0;
                    } else {
                        off_rb += off.0;
                    }
                }
            }
        }
        eprintln!("no-trap control (rule off): bouncy|bouncy {off_bb}, rubber|bouncy {off_rb} runs over 40 tiles/s");
        assert!(off_bb > 0 && off_rb > 0, "the control saw no trap: {off_bb} {off_rb}");
    }

    /// no gain between two surfaces: a ball sent straight across a pocket (no key, top-down) at 3 to 30 tiles/s: a hit
    /// within the streak (LEVEL_STREAK steps) of the one before leaves no faster than it came (Box2D's bounce at 1 keeps it
    /// to f32's rounding; a hit after a longer crossing may bounce in full, as on any lone wall), no hit after the first
    /// leaves faster than the first left, and the speed never grows from one wall to the next. Control: the rule off
    /// gains on a later hit in most runs
    #[test]
    fn level_never_gains() {
        let streak = super::super::softbounce::LEVEL_STREAK as usize;
        let mut ctl = 0;
        for (ma, mb) in [("bouncy", "bouncy"), ("rubber", "bouncy"), ("bouncy", "rubber")] {
            for gap in [2usize, 3, 5, 8] {
                let map = pocket(ma, mb, 11, 12 + gap, false, false);
                for v in [3.0, 6.0, 12.0, 20.0, 30.0] {
                    let run = |on: bool| {
                        let (mut room, i) = room_of(&map, on);
                        place(&mut room, i, 11.0 + (gap as f64 + 1.0) / 2.0 + 0.5, 7.5, v, 0.0);
                        let h = room.players[i].h;
                        let (mut hits, mut prev) = (vec![], v);
                        for t in 0..900 {
                            room.players[i].keys = 0;
                            room.step();
                            let vx = room.sim.body(h).vx;
                            if prev.signum() != vx.signum() && prev != 0.0 && vx != 0.0 {
                                hits.push((prev.abs(), vx.abs(), t));
                            }
                            prev = vx;
                        }
                        hits
                    };
                    let (on, off) = (run(true), run(false));
                    let gained = |h: &[(f64, f64, usize)]| h.windows(2).any(|w| w[1].2 - w[0].2 <= streak && w[1].1 > w[1].0 * 1.001 + 1e-6);
                    eprintln!("never-gains {ma}|{mb} gap {gap} v {v}: on {} hits, first {:?}, last {:?}; off gains {}", on.len(), on.first(), on.last(), gained(&off));
                    assert!(!gained(&on), "{ma}|{mb} gap {gap} v {v}: gained within the streak after the first hit {on:?}");
                    if let Some(f) = on.first() {
                        assert!(on.iter().skip(1).all(|h| h.1 <= f.1 * 1.001 + 1e-6), "{ma}|{mb} gap {gap} v {v}: faster than the first bounce {on:?}");
                    }
                    for w in on.windows(2).skip(1) {
                        assert!(w[1].0 <= w[0].1 * 1.001 + 1e-6, "{ma}|{mb} gap {gap} v {v}: faster at the next wall {on:?}");
                    }
                    if ma == "bouncy" && mb == "bouncy" && gained(&off) {
                        ctl += 1;
                    }
                }
            }
        }
        eprintln!("never-gains control: the rule off gained within the streak in {ctl} of 20 bouncy|bouncy runs");
        assert!(ctl >= 10, "the control (rule off) gained in only {ctl} bouncy|bouncy runs");
    }

    /// open play is as before, to the bit: one bouncy wall (the box's right wall, the rest plain), a bouncy corner (right
    /// wall and floor: normals 90 degrees apart), a bouncy floor under gravity bounced on again and again, at 0 to 75
    /// degrees, 0.25 to 20 tiles/s, key or not: the rule on against off, every step's body
    #[test]
    fn level_open_play_same() {
        let one = |gravity: bool, floor: bool| {
            let mut rows: Vec<Vec<char>> = (0..16).map(|y| (0..24).map(|x| if x == 0 || y == 0 || x == 23 || y == 15 { '#' } else { '.' }).collect()).collect();
            rows[7][1] = 'r';
            rows[7][2] = 'b';
            let mut wm = serde_json::Map::new();
            for y in 1..15 {
                wm.insert(format!("23,{y}"), json!("bouncy"));
            }
            if floor {
                for x in 1..23 {
                    wm.insert(format!("{x},15"), json!("bouncy"));
                }
            }
            let mut map = json!({ "id": "level-one", "name": "Level one", "author": "test", "mode": "ctf", "wallMat": wm });
            if gravity {
                map["gravity"] = json!(11);
            }
            map["tiles"] = json!(rows.iter().map(|r| r.iter().collect::<String>()).collect::<Vec<_>>());
            map
        };
        let mut n = 0;
        for (gravity, floor) in [(false, false), (true, false), (false, true), (true, true)] {
            let map = one(gravity, floor);
            for keys in [0u32, KEY_RIGHT] {
                for deg in [0.0f64, 30.0, 60.0, 75.0] {
                    for v in [0.25, 1.2, 2.45, 3.5, 8.0, 20.0] {
                        let tr = |on: bool| {
                            let (mut room, i) = room_of(&map, on);
                            let a = deg.to_radians();
                            place(&mut room, i, 23.0 - R - 1.5, if gravity { 13.0 } else { 7.5 }, v * a.cos(), if floor { v * a.sin() } else { -v * a.sin() });
                            let h = room.players[i].h;
                            let mut out = vec![];
                            for _ in 0..600 {
                                room.players[i].keys = keys;
                                room.step();
                                let b = room.sim.body(h);
                                out.extend([b.px.to_bits(), b.py.to_bits(), b.vx.to_bits(), b.vy.to_bits()]);
                            }
                            out
                        };
                        assert!(tr(true) == tr(false), "open play changed: gravity {gravity} floor {floor} keys {keys} {deg} deg {v}");
                        n += 1;
                    }
                }
            }
        }
        eprintln!("open-play: {n} runs, the rule on the same as off to the bit");
    }

    /// the page's predictor plays the rule as the room does: a rattle in a bouncy|bouncy and a rubber|bouncy pocket (fast
    /// and slow, a key held or none), replays put back 1, 2, 4, 6 and 8 ticks on every tick end on the Room's bits (top-
    /// down) and its memory. Controls: the memory not put back (LEVEL_NO_BACK) leaves the room; the predictor with the
    /// rule off against a room with it off (a new page on an old room) is the room's too
    #[test]
    fn pred_level_replays_as_the_room() {
        type Sc = (&'static str, &'static str, usize, f64, u32);
        let scripts: [Sc; 5] = [("bouncy", "bouncy", 2, 4.0, 0), ("bouncy", "bouncy", 3, 9.0, 0), ("rubber", "bouncy", 2, 2.0, KEY_RIGHT), ("rubber", "bouncy", 3, 6.0, 0), ("bouncy", "bouncy", 2, 0.0, KEY_LEFT)];
        const NS: usize = 300;
        // (the memory without the bodies' handles, which differ between a Room and a predictor: pressed contacts, each
        // soft bounce's age and normal, each remembered hit's age, normal and level)
        type Mem = (usize, Vec<(u64, u64, u64)>, Vec<(u64, u64, u64, bool)>);
        let mem = |s: &crate::sim::Sim| -> Mem {
            let m = s.soft_mem();
            (m.pressed.len(), m.last.iter().map(|l| (l.1, l.2.to_bits(), l.3.to_bits())).collect(), m.level.iter().map(|l| (l.1, l.2.to_bits(), l.3.to_bits(), l.4)).collect())
        };
        let bits = |b: &crate::sim::Body| [b.px.to_bits(), b.py.to_bits(), b.angle.to_bits(), b.vx.to_bits(), b.vy.to_bits(), b.w.to_bits()];
        let mut control_seen = false;
        let mut failed = vec![];
        for (ma, mb, gap, v, keys) in scripts {
            let map = pocket(ma, mb, 11, 12 + gap, false, false);
            for on in [true, false] {
                let (mut room, i) = room_of(&map, on);
                place(&mut room, i, 11.0 + (gap as f64 + 1.0) / 2.0 + 0.5, 7.5, v, 0.0);
                let h = room.players[i].h;
                let t0 = room.tick;
                let mut want = vec![(bits(room.sim.body(h)), mem(&room.sim))];
                for _ in 0..NS {
                    room.players[i].keys = keys;
                    room.step();
                    want.push((bits(room.sim.body(h)), mem(&room.sim)));
                }
                let level_hits = want.windows(2).filter(|w| w[1].1 .2 != w[0].1 .2).count();
                let base = base_of(&map, on);
                let run = |lag: usize| {
                    let mut p = Pred::open(&map, &base);
                    p.ball(1, 1);
                    let (mut first, mut mem_off) = (None, 0);
                    for t in 1..=NS {
                        let k0 = if lag == 0 || t == 1 { t } else { t.saturating_sub(lag).max(2) };
                        if lag > 0 || t == 1 {
                            let s = want[k0 - 1].0.map(f64::from_bits);
                            p.set(1, true, s[0], s[1], s[2], s[3], s[4], s[5]);
                        }
                        for k in k0..=t {
                            p.keys(1, keys, 0);
                            p.step(t0 + k as u32, PHASE_PLAYING);
                        }
                        if bits(p.room.sim.body(p.room.players[0].h)) != want[t].0 && first.is_none() {
                            first = Some(t);
                        }
                        if mem(&p.room.sim) != want[t].1 {
                            mem_off += 1;
                        }
                    }
                    (first, mem_off)
                };
                let st = run(0);
                assert_eq!(st, (None, 0), "{ma}|{mb} gap {gap} v {v} keys {keys} rule {on}: stepped straight through, not the room");
                for lag in [1usize, 2, 4, 6, 8] {
                    let got = run(lag);
                    LEVEL_NO_BACK.with(|o| o.set(true));
                    let ctl = run(lag);
                    LEVEL_NO_BACK.with(|o| o.set(false));
                    eprintln!("pred-level {ma}|{mb} gap {gap} v {v} keys {keys} rule {on} ({level_hits} memory changes) lag {lag}: first off {:?} memory off {}; control (not put back) first off {:?} memory off {}", got.0, got.1, ctl.0, ctl.1);
                    if got != (None, 0) {
                        failed.push(format!("{ma}|{mb} gap {gap} v {v} keys {keys} rule {on} lag {lag}: {got:?}"));
                    }
                    if on && ctl != (None, 0) {
                        control_seen = true;
                    }
                }
            }
        }
        assert!(failed.is_empty(), "replays left the room: {failed:#?}");
        assert!(control_seen, "the control (memory not put back) never left the room");
    }

    // ---- bouncy-box ----
    /// the verifier's closed box (verify-13n vfy13n-tests.diff vfy_box): inner s by s tiles from (8, 3); sides left,
    /// top, right, bottom made of `m` (bouncy, rubber, plain)
    pub(crate) fn closed_box(s: usize, m: [&str; 4], gravity: bool) -> Value {
        let mut rows: Vec<Vec<char>> = (0..16).map(|y| (0..24).map(|x| if x == 0 || y == 0 || x == 23 || y == 15 { '#' } else { '.' }).collect()).collect();
        rows[14][1] = 'r';
        rows[14][2] = 'b';
        let (x0, y0) = (8usize, 3usize);
        let (x1, y1) = (x0 + s + 1, y0 + s + 1);
        let mut wm = serde_json::Map::new();
        let mut put = |x: usize, y: usize, mm: &str, rows: &mut Vec<Vec<char>>| {
            rows[y][x] = if mm == "rubber" { '=' } else { '#' };
            if mm == "bouncy" {
                wm.insert(format!("{x},{y}"), json!("bouncy"));
            }
        };
        for y in y0..=y1 {
            put(x0, y, m[0], &mut rows);
            put(x1, y, m[2], &mut rows);
        }
        for x in x0 + 1..x1 {
            put(x, y0, m[1], &mut rows);
            put(x, y1, m[3], &mut rows);
        }
        let mut map = json!({ "id": "vfy-box", "name": "Vfy box", "author": "test", "mode": "ctf" });
        if gravity {
            map["gravity"] = json!(11);
        }
        if !wm.is_empty() {
            map["wallMat"] = Value::Object(wm);
        }
        map["tiles"] = json!(rows.iter().map(|r| r.iter().collect::<String>()).collect::<Vec<_>>());
        map
    }
    /// one run in the box (the verifier's vfy_box_run): started at its middle at `v` tiles/s, `deg` degrees, `keys` held
    /// 1800 steps: the fastest in the last 300 steps, and the fastest at all
    fn box_run(map: &Value, s: usize, lv: Option<u8>, v: f64, deg: f64, keys: u32) -> (f64, f64) {
        let (mut room, i) = room_lv(map, lv);
        let c = 8.0 + 1.0 + s as f64 / 2.0;
        let cy = 3.0 + 1.0 + s as f64 / 2.0;
        let a = deg.to_radians();
        place(&mut room, i, c, cy, v * a.cos(), v * a.sin());
        let (mut late, mut top) = (0.0f64, 0.0f64);
        for t in 0..1800 {
            room.players[i].keys = keys;
            room.step();
            let sp = speed(&room, i);
            top = top.max(sp);
            if t >= 1500 {
                late = late.max(sp);
            }
        }
        (late, top)
    }
    const BOX_KINDS: [(&str, [&str; 4]); 3] = [("bouncy x4", ["bouncy"; 4]), ("bouncy sides, rubber top/bottom", ["bouncy", "rubber", "bouncy", "rubber"]), ("bouncy left/top, plain right/bottom", ["bouncy", "bouncy", "plain", "plain"])];
    /// a box's runs (the verifier's grid: 4 speeds x 5 angles x 3 key sets) under one rule: (late over 40, late over 10,
    /// the top late speed)
    fn box_rows(map: &Value, s: usize, lv: Option<u8>) -> (usize, usize, f64) {
        let (mut f40, mut f10, mut top) = (0, 0, 0.0f64);
        for v in [1.0, 3.0, 6.0, 12.0] {
            for deg in [20.0, 37.0, 45.0, 63.0, 135.0] {
                for keys in [0u32, KEY_RIGHT, KEY_LEFT | KEY_UP] {
                    let (late, _) = box_run(map, s, lv, v, deg, keys);
                    f40 += (late > 40.0) as usize;
                    f10 += (late > 10.0) as usize;
                    top = top.max(late);
                }
            }
        }
        (f40, f10, top)
    }

    /// the verifier's attack (vfy13n_box), every row: bouncy-box (a server's), bouncy-level alone (1) and off (0), late
    /// over 40 and over 10 tiles/s of 60 runs a box (prints; run by name)
    #[test]
    #[ignore]
    fn box_lab() {
        for (name, m) in BOX_KINDS {
            for gravity in [false, true] {
                for s in [2usize, 3, 4, 6] {
                    let map = closed_box(s, m, gravity);
                    let (bx, lv, off) = (box_rows(&map, s, None), box_rows(&map, s, Some(1)), box_rows(&map, s, Some(0)));
                    eprintln!("BOXLAB {name} gravity {gravity} inner {s}: >40 box {} level {} off {}; >10 box {} level {} off {}; top box {:.2} level {:.2} off {:.2}", bx.0, lv.0, off.0, bx.1, lv.1, off.1, bx.2, lv.2, off.2);
                }
            }
        }
    }

    /// bouncy-box: no closed box of bouncy walls (or bouncy sides with rubber top and bottom), 2 to 6 tiles inside, with
    /// gravity or top-down, keeps a ball at the exit cap: of the verifier's 60 runs a box none ends over 40 tiles/s.
    /// Control: bouncy-level alone (a page on a 13n room) traps in the gravity boxes (the verifier's M1)
    #[test]
    fn box_no_trap() {
        let mut ctl = 0;
        for (name, m) in &BOX_KINDS[..2] {
            for gravity in [true, false] {
                for s in [2usize, 3, 4, 6] {
                    let map = closed_box(s, *m, gravity);
                    let bx = box_rows(&map, s, None);
                    eprintln!("box-no-trap {name} gravity {gravity} inner {s}: box {bx:?}");
                    assert_eq!(bx.0, 0, "{name} gravity {gravity} inner {s}: trapped at over 40 tiles/s {bx:?}");
                    if gravity && s == 3 {
                        let lv = box_rows(&map, s, Some(1));
                        eprintln!("box-no-trap control {name} inner {s}: bouncy-level alone {lv:?}");
                        ctl += lv.0;
                    }
                }
            }
        }
        assert!(ctl > 0, "the control (bouncy-level alone) saw no trap");
    }

    /// bouncy-box's memory: random hits on random faces; the body's newest entry is always the one bouncy-level alone
    /// holds, so a hit level under bouncy-level is level under bouncy-box; the body keeps at most LEVEL_FACES entries, one
    /// a face (pairwise within SOFT_SAME apart), newest last. A planted control (the newest entry's level flipped) breaks it
    #[test]
    fn box_memory_keeps_the_last() {
        use super::super::softbounce::{level_note, level_of, LEVEL_FACES, LEVEL_STREAK, SOFT_SAME};
        let mut seed = 0x2545f4914f6cdd1du64;
        let mut rnd = || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        let (mut more, mut n) = (0, 0);
        for _run in 0..400 {
            let (mut one, mut many): (Vec<(i32, u64, f64, f64, bool)>, Vec<(i32, u64, f64, f64, bool)>) = (vec![], vec![]);
            let mut now = 1000u64;
            for _ in 0..200 {
                now += rnd() % (LEVEL_STREAK / 3);
                let b = (rnd() % 3) as i32;
                let a = (rnd() % 12) as f64 * std::f64::consts::PI / 6.0 + (rnd() % 100) as f64 * 1e-3;
                let (nx, ny) = (a.cos(), a.sin());
                let (l1, l2) = (level_of(&one, b, now, nx, ny, false, 1), level_of(&many, b, now, nx, ny, true, 1));
                assert!(!l1 || l2, "level under bouncy-level, not under bouncy-box");
                more += (l2 && !l1) as usize;
                n += 1;
                let vin = if rnd() % 5 == 0 { 0.01 } else { 2.0 };
                level_note(&mut one, b, now, vin, nx, ny, l1, false, 1);
                level_note(&mut many, b, now, vin, nx, ny, l2, true, 1);
                for bb in 0..3 {
                    let o = one.iter().find(|l| l.0 == bb);
                    let k: Vec<_> = many.iter().filter(|l| l.0 == bb).collect();
                    assert!(k.len() <= LEVEL_FACES);
                    assert_eq!(o.map(|l| (l.1, l.2.to_bits(), l.3.to_bits())), k.last().map(|l| (l.1, l.2.to_bits(), l.3.to_bits())), "the newest entry is not bouncy-level's");
                    for i in 0..k.len() {
                        for j in i + 1..k.len() {
                            assert!(k[i].2 * k[j].2 + k[i].3 * k[j].3 <= SOFT_SAME, "two entries on one face");
                            assert!(k[i].1 <= k[j].1, "not newest last");
                        }
                    }
                }
            }
        }
        eprintln!("box-memory: {n} hits, {more} level only under bouncy-box");
        assert!(more > 0, "bouncy-box never added a level hit");
        // (control: a memory whose newest entry lost its level would say a same-face hit is not level)
        let mut many = vec![];
        level_note(&mut many, 1, 10, 2.0, 0.0, 1.0, true, true, 1);
        assert!(level_of(&many, 1, 11, 0.0, 1.0, true, 1));
        many[0].4 = false;
        assert!(!level_of(&many, 1, 11, 0.0, 1.0, true, 1), "the planted control did not change the answer");
    }

    /// the page's predictor plays bouncy-box as the room does: closed top-down boxes of bouncy walls (inner 2 to 4, a key
    /// held or none), where a body remembers up to four faces at once. Stepped straight: the Room's bits and memory at
    /// every tick. With replays put back 1, 2, 4 and 8 ticks on every tick: every replay starts from the Room's memory of
    /// that tick (all four faces, their ages and levels) wherever bouncy-level alone does, and ends within 0.0001 tiles
    /// of the Room (measured 0.00000, box; a closed box's corner contacts replay off the Room's low bits with the rule off
    /// too, a predictor limit older than this rule). Beside it, bouncy-level alone on both sides (13n): its replays
    /// started on another memory and ended up to 0.56 tiles off in two of the four boxes. Controls: the memory not put back
    /// (LEVEL_NO_BACK) starts replays from another memory; a page told bl 1 (bouncy-level alone, a 13n room's word) leaves
    /// the bouncy-box room stepping straight. (Gravity boxes: the Pred's gravity steps need the page's jump and footing
    /// hints, predict_grav.rs's harness; the rule's code is the Sim's own either way, and bouncy_box_follows_bl checks the
    /// switch)
    #[test]
    fn pred_box_replays_as_the_room() {
        const NS: usize = 400;
        type Mem = Vec<(u64, u64, u64, bool)>;
        let mem = |s: &crate::sim::Sim| -> Mem { s.soft_mem().level.iter().map(|l| (l.1, l.2.to_bits(), l.3.to_bits(), l.4)).collect() };
        let bits = |b: &crate::sim::Body| [b.px.to_bits(), b.py.to_bits(), b.angle.to_bits(), b.vx.to_bits(), b.vy.to_bits(), b.w.to_bits()];
        let (mut failed, mut most, mut ctl_back, mut ctl_bl) = (vec![], 0, false, false);
        let (mut far_on, mut far_off) = (0.0f64, 0.0f64);
        for (s, v, deg, keys) in [(3usize, 6.0, 20.0, 0u32), (2, 12.0, 45.0, 0), (4, 3.0, 63.0, KEY_RIGHT), (3, 9.0, 135.0, KEY_LEFT | KEY_UP)] {
            let map = closed_box(s, ["bouncy"; 4], false);
            let want_of = |lv: Option<u8>| {
                let (mut room, i) = room_lv(&map, lv);
                let a = f64::to_radians(deg);
                place(&mut room, i, 8.0 + 1.0 + s as f64 / 2.0, 3.0 + 1.0 + s as f64 / 2.0, v * a.cos(), v * a.sin());
                let h = room.players[i].h;
                let mut want = vec![(bits(room.sim.body(h)), mem(&room.sim))];
                for _ in 0..NS {
                    room.players[i].keys = keys;
                    room.step();
                    want.push((bits(room.sim.body(h)), mem(&room.sim)));
                }
                (room.tick - NS as u32, want)
            };
            let (t0, want) = want_of(None);
            let (t0_off, want_off) = want_of(Some(0));
            let (t0_lv, want_lv) = want_of(Some(1));
            most = most.max(want.iter().map(|w| w.1.len()).max().unwrap_or(0));
            // (lag 0: stepped straight; else replays: (first tick off the Room's bits, ends on another memory, starts on
            // another memory, furthest end from the Room in tiles))
            let run = |lag: usize, lv: Option<u8>, want: &[([u64; 6], Mem)], t0: u32| {
                let base = base_lv(&map, lv);
                let mut p = Pred::open(&map, &base);
                p.ball(1, 1);
                let (mut first, mut end_off, mut start_off, mut far) = (None, 0, 0, 0.0f64);
                for t in 1..=NS {
                    let k0 = if lag == 0 || t == 1 { t } else { t.saturating_sub(lag).max(2) };
                    if lag > 0 || t == 1 {
                        let st = want[k0 - 1].0.map(f64::from_bits);
                        p.set(1, true, st[0], st[1], st[2], st[3], st[4], st[5]);
                        if t > 1 {
                            p.soft_rewind(t0 + k0 as u32);
                            start_off += (mem(&p.room.sim) != want[k0 - 1].1) as usize;
                        }
                    }
                    for k in k0..=t {
                        p.keys(1, keys, 0);
                        p.step(t0 + k as u32, PHASE_PLAYING);
                    }
                    let b = p.room.sim.body(p.room.players[0].h);
                    if bits(b) != want[t].0 && first.is_none() {
                        first = Some(t);
                    }
                    let w = want[t].0.map(f64::from_bits);
                    far = far.max((b.px - w[0]).hypot(b.py - w[1]));
                    end_off += (mem(&p.room.sim) != want[t].1) as usize;
                }
                (first, end_off, start_off, far)
            };
            let st = run(0, None, &want, t0);
            eprintln!("pred-box inner {s} v {v} deg {deg} keys {keys} stepped straight: {st:?}");
            if st.0.is_some() || st.1 > 0 {
                failed.push(format!("inner {s} v {v} deg {deg} keys {keys} stepped straight: {st:?}"));
            }
            for lag in [1usize, 2, 4, 8] {
                let got = run(lag, None, &want, t0);
                LEVEL_NO_BACK.with(|o| o.set(true));
                let ctl = run(lag, None, &want, t0);
                LEVEL_NO_BACK.with(|o| o.set(false));
                let off = run(lag, Some(0), &want_off, t0_off);
                let lvl = run(lag, Some(1), &want_lv, t0_lv);
                eprintln!("pred-box inner {s} v {v} deg {deg} keys {keys} lag {lag}: starts off {} ends off {} far {:.5} (first {:?}); bouncy-level alone both sides starts off {} ends off {} far {:.5} (first {:?}); rule off both sides far {:.5} (first {:?}); not put back starts off {}", got.2, got.1, got.3, got.0, lvl.2, lvl.1, lvl.3, lvl.0, off.3, off.0, ctl.2);
                if got.2 > lvl.2.max(0) && lvl.2 == 0 {
                    failed.push(format!("inner {s} v {v} deg {deg} keys {keys} lag {lag}: {} replays start on another memory (bouncy-level alone: none)", got.2));
                }
                ctl_back |= ctl.2 > 0;
                far_on = far_on.max(got.3);
                far_off = far_off.max(off.3);
            }
            let c = run(0, Some(1), &want, t0);
            eprintln!("pred-box control inner {s} (bl 1 against the bouncy-box room, stepped straight): {c:?}");
            ctl_bl |= c.0.is_some() || c.1 > 0;
        }
        eprintln!("pred-box: up to {most} faces remembered a body; replay ends furthest {far_on:.5} tiles (rule off on both sides {far_off:.5})");
        assert!(failed.is_empty(), "the predictor left the room: {failed:#?}");
        assert!(far_on < 0.0001, "a replay ended {far_on} tiles from the room");
        assert!(most >= 3, "the boxes never held more than {most} faces: not bouncy-box's case");
        assert!(ctl_back, "the control (memory not put back) never started from another memory");
        assert!(ctl_bl, "the control (bl 1) never left the bouncy-box room");
    }

    /// the switch: a server's phys (no bouncyLevel) plays bouncy-box; a page's predictor as RoomInfo.bl says: 2 bouncy-box,
    /// 1 bouncy-level alone (a 13n room), 0 or none from an older room off; RoomInfo says bl 2 on a map with a bouncy wall
    #[test]
    fn bouncy_box_follows_bl() {
        let map = closed_box(3, ["bouncy"; 4], true);
        for (lv, level, boxed) in [(None, true, true), (Some(2u8), true, true), (Some(3), true, true), (Some(1), true, false), (Some(0), false, false)] {
            let p = Pred::open(&map, &base_lv(&map, lv));
            assert_eq!((p.room.sim.bouncy_level, p.room.sim.bouncy_box), (level, boxed), "phys.bouncyLevel {lv:?}");
        }
        let (room, _) = room_lv(&map, None);
        assert_eq!(crate::session::room_info("r", &room, "local", None)["bl"], json!(2));
        let (room, _) = room_lv(&map, Some(1));
        assert_eq!(crate::session::room_info("r", &room, "local", None)["bl"], json!(1));
        let (room, _) = room_lv(&closed_box(3, ["plain"; 4], true), None);
        assert!(crate::session::room_info("r", &room, "local", None).get("bl").is_none());
    }
}
