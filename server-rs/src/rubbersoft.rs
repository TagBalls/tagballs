//! rubber-soft's lab and tests (the rule is softbounce.rs's): every surface meant to bounce, hit slowly. Each probe
//! runs on a room whose phys says rubberSoft 0 (a page's predictor on a server from before: the old way) or not (a
//! server's room: the rule on).

#[cfg(test)]
pub(crate) mod tests {
    use super::super::softbounce::{tests::R, SOFT_CAP, SOFT_MIN};
    use super::super::{base, Room, PHASE_PLAYING};
    use crate::sim::KEY_RIGHT;
    use serde_json::{json, Value};

    /// a 24 by 16 box of plain walls with `edit` applied to the map (rows, then any other fields); gravity 11 or none
    pub(crate) fn box_map(gravity: bool, edit: &dyn Fn(&mut Vec<Vec<char>>, &mut Value)) -> Value {
        let mut rows: Vec<Vec<char>> = (0..16).map(|y| (0..24).map(|x| if x == 0 || y == 0 || x == 23 || y == 15 { '#' } else { '.' }).collect()).collect();
        rows[7][1] = 'r';
        rows[7][2] = 'b';
        let mut map = json!({ "id": "rubber-lab", "name": "Rubber lab", "author": "test", "mode": "ctf" });
        if gravity {
            map["gravity"] = json!(11);
        }
        edit(&mut rows, &mut map);
        map["tiles"] = json!(rows.iter().map(|r| r.iter().collect::<String>()).collect::<Vec<_>>());
        map
    }
    /// the map's base: a server's (rule on) or with phys.rubberSoft 0 (the old way, as a page on a server from before)
    pub(crate) fn base_of(map: &Value, on: bool) -> Value {
        let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        if !on {
            b["phys"]["rubberSoft"] = json!(0);
        }
        b
    }
    pub(crate) fn room_of(map: &Value, on: bool) -> (Room, usize) {
        let mut b = base_of(map, on);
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
        assert_eq!(room.sim.rubber_soft, on);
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

    /// a surface: its name, gravity, the map, where the ball starts, the normal out of the face it meets
    #[derive(Clone)]
    pub(crate) struct Surf {
        pub name: &'static str,
        pub map: Value,
        pub at: (f64, f64),
        pub n: (f64, f64),
    }
    fn rot(n: (f64, f64), deg: f64) -> (f64, f64) {
        let a = deg.to_radians();
        let (c, s) = (crate::jsmath::cos(a), crate::jsmath::sin(a));
        (n.0 * c - n.1 * s, n.0 * s + n.1 * c)
    }
    /// the ball sent into the surface at `speed`, `deg` off head-on, no key: (its speed in along the normal the step
    /// before the hit, the most it leaves at along the normal in the 30 steps after)
    pub(crate) fn hit(s: &Surf, on: bool, speed: f64, deg: f64) -> (f64, f64) {
        let (mut room, i) = room_of(&s.map, on);
        let d = rot((-s.n.0, -s.n.1), deg);
        place(&mut room, i, s.at.0, s.at.1, speed * d.0, speed * d.1);
        let h = room.players[i].h;
        let (mut vin, mut out, mut at) = (0.0f64, 0.0f64, -1i64);
        for t in 0..400 {
            let b = room.sim.body(h);
            let v = -(b.vx * s.n.0 + b.vy * s.n.1);
            room.players[i].keys = 0;
            room.step();
            let b = room.sim.body(h);
            let v2 = -(b.vx * s.n.0 + b.vy * s.n.1);
            if at < 0 && v > 0.0 && v2 < v * 0.5 {
                at = t;
                vin = v;
            }
            if at >= 0 {
                out = out.max(-v2);
                if t - at > 30 {
                    break;
                }
            }
        }
        (vin, out)
    }
    /// the ball's every place and speed, bit for bit, sent into the surface as `hit` sends it, for 90 steps
    pub(crate) fn trace(s: &Surf, on: bool, speed: f64, deg: f64) -> Vec<u64> {
        let (mut room, i) = room_of(&s.map, on);
        let d = rot((-s.n.0, -s.n.1), deg);
        place(&mut room, i, s.at.0, s.at.1, speed * d.0, speed * d.1);
        let h = room.players[i].h;
        let mut out = vec![];
        for _ in 0..90 {
            room.players[i].keys = 0;
            room.step();
            let b = room.sim.body(h);
            out.extend([b.px.to_bits(), b.py.to_bits(), b.vx.to_bits(), b.vy.to_bits()]);
        }
        out
    }

    /// the right wall (x 23) as `mat`: rubber tiles ('='), or wallMat on its plain tiles (any material's name)
    fn right_wall(gravity: bool, mat: &'static str, tile: bool) -> Value {
        box_map(gravity, &|rows, map| {
            let mut wm = serde_json::Map::new();
            for y in 1..15 {
                if tile {
                    rows[y][23] = '=';
                } else {
                    wm.insert(format!("23,{y}"), json!(mat));
                }
            }
            if !wm.is_empty() {
                map["wallMat"] = Value::Object(wm);
            }
        })
    }
    /// every static rubber surface, top-down: the tile, wallMat on a wall, a corner tile's slope, a drawn wall (straight
    /// and slanted), a round wall piece (pillar), a fixed block
    pub(crate) fn rubber_surfaces() -> Vec<Surf> {
        let k = 0.25 + R;
        let q = std::f64::consts::FRAC_1_SQRT_2;
        vec![
            Surf { name: "tile =", map: right_wall(false, "rubber", true), at: (23.0 - k, 7.5), n: (-1.0, 0.0) },
            Surf { name: "wallMat rubber", map: right_wall(false, "rubber", false), at: (23.0 - k, 7.5), n: (-1.0, 0.0) },
            // ('7' fills the top-left half of its cell: its slope from (13, 7) to (12, 8) faces down and right)
            Surf {
                name: "corner tile slope",
                map: box_map(false, &|rows, map| {
                    rows[7][12] = '7';
                    map["wallMat"] = json!({ "12,7": "rubber" });
                }),
                at: (12.5 + k * q, 7.5 + k * q),
                n: (q, q),
            },
            Surf { name: "drawn wall", map: box_map(false, &|_, map| map["drawn"] = json!([{ "pts": [[20, 3], [20, 12]], "mat": "rubber" }])), at: (20.0 - k, 7.5), n: (-1.0, 0.0) },
            Surf { name: "drawn slant", map: box_map(false, &|_, map| map["drawn"] = json!([{ "pts": [[17, 11], [23, 5]], "mat": "rubber" }])), at: (20.0 - k * q, 8.0 - k * q), n: (-q, -q) },
            Surf { name: "pillar piece", map: box_map(false, &|_, map| map["shapes"] = json!({ "18,7": "pillar2:0:rubber" })), at: (18.0 - k, 8.0), n: (-1.0, 0.0) },
            Surf { name: "fixed block", map: box_map(false, &|_, map| map["objects"] = json!([{ "id": "b", "kind": "block", "x": 19.5, "y": 7.5, "angle": 0, "params": { "mat": "rubber" } }])), at: (18.5 - k, 7.5), n: (-1.0, 0.0) },
        ]
    }
    /// a motor's arm as a wall (a spinner wired to a button the map hasn't got: it never turns, a kinematic body still),
    /// of `mat`
    pub(crate) fn still_motor(mat: &'static str) -> Surf {
        Surf {
            name: if mat == "rubber" { "still motor rubber" } else { "still motor bouncy" },
            map: box_map(false, &|_, map| map["contraptions"] = json!([{ "id": "m", "kind": "spinner", "x": 12, "y": 7.5, "mat": mat, "wire": [1, 1], "act": "run" }])),
            at: (12.0, 7.75 + 0.25 + R),
            n: (0.0, 1.0),
        }
    }

    /// a turning motor of `mat` (90 degrees a second) sweeping into the ball at rest 2 tiles from its middle: (the
    /// arm's speed there, the fastest the ball moves in the 40 steps after the arm reaches it)
    pub(crate) fn swept(mat: &str, on: bool) -> (f64, f64) {
        let map = box_map(false, &|_, map| map["contraptions"] = json!([{ "id": "m", "kind": "spinner", "x": 12, "y": 7.5, "mat": mat, "speed": 30 }]));
        let (mut room, i) = room_of(&map, on);
        let h = room.players[i].h;
        // (the arm turns clockwise on the screen (y down): the ball 2 tiles off its middle, a quarter turn ahead)
        place(&mut room, i, 12.0, 9.5, 0.0, 0.0);
        let (mut arm, mut top, mut at) = (0.0f64, 0.0f64, -1i64);
        for t in 0..800 {
            room.players[i].keys = 0;
            room.step();
            let b = room.sim.body(h);
            let sp = crate::room::js_hypot(b.vx, b.vy);
            if at < 0 && sp > 0.05 {
                at = t;
                arm = 2.0 * 30f64.to_radians();
            }
            if at >= 0 {
                top = top.max(sp);
                if t - at > 40 {
                    break;
                }
            }
        }
        (arm, top)
    }
    /// gravity map, the ball dropped from `drop` tiles onto a rubber floor (tiles '='): (landing speed, the speed it
    /// leaves at, still hopping over steps 300 to 420)
    pub(crate) fn drop_on(on: bool, d: f64, kind: &str) -> (f64, f64, f64) {
        let map = box_map(true, &|rows, map| {
            if kind == "tile" {
                for x in 1..23 {
                    rows[15][x] = '=';
                }
            } else if kind == "tramp" {
                map["contraptions"] = json!([{ "id": "t", "kind": "tramp", "x": 8.5, "y": 14.5, "angle": 0 }]);
            }
        });
        let (mut room, i) = room_of(&map, on);
        let h = room.players[i].h;
        let floor = if kind == "tramp" { 14.25 } else { 15.0 };
        place(&mut room, i, 8.5, floor - R - d, 0.0, 0.0);
        let (mut vin, mut out, mut at, mut late) = (0.0, 0.0f64, -1i64, 0.0f64);
        for t in 0..420 {
            let v = room.sim.body(h).vy;
            room.players[i].keys = 0;
            room.step();
            let b = room.sim.body(h);
            if at < 0 && v > 0.0 && b.vy < v * 0.5 {
                at = t;
                vin = v;
            }
            if at >= 0 && t - at <= 30 {
                out = out.max(-b.vy);
            }
            if t >= 300 {
                late = late.max(-b.vy);
            }
        }
        (vin, out, late)
    }

    /// Right held from `gap` tiles off a rubber right wall (tiles) for 300 steps: (the first speed away, the fastest
    /// away over the last 60 steps, the widest swing in x then); gap 0: touching it from the start
    pub(crate) fn key_into(on: bool, gap: f64, gravity: bool) -> (f64, f64, f64) {
        let (mut room, i) = room_of(&right_wall(gravity, "rubber", true), on);
        place(&mut room, i, 23.0 - R - gap.max(0.005), if gravity { 14.5 } else { 7.5 }, 0.0, 0.0);
        let h = room.players[i].h;
        let (mut first, mut late, mut left, mut lo, mut hi) = (0.0f64, 0.0f64, false, f64::INFINITY, f64::NEG_INFINITY);
        for t in 0..300 {
            room.players[i].keys = KEY_RIGHT;
            room.step();
            let b = room.sim.body(h);
            let v = -b.vx;
            if !left && v > 0.0 && t > 0 {
                first = v;
                left = true;
            }
            if t >= 240 {
                late = late.max(v);
                lo = lo.min(b.px);
                hi = hi.max(b.px);
            }
        }
        (first, late, hi - lo)
    }

    /// a rubber corner (top-right, both walls rubber tiles), the ball sent into it at 45 degrees at `speed`: (the most it
    /// leaves the right wall at, the most it leaves the top at, in the 60 steps after it first touches)
    pub(crate) fn corner(on: bool, speed: f64) -> (f64, f64) {
        let map = box_map(false, &|rows, _| {
            for y in 0..16 {
                rows[y][23] = '=';
            }
            for x in 0..24 {
                rows[0][x] = '=';
            }
        });
        let (mut room, i) = room_of(&map, on);
        let q = std::f64::consts::FRAC_1_SQRT_2;
        place(&mut room, i, 23.0 - R - 0.3, 1.0 + R + 0.3, speed * q, -speed * q);
        let h = room.players[i].h;
        let (mut ox, mut oy, mut at) = (0.0f64, 0.0f64, -1i64);
        for t in 0..300 {
            room.players[i].keys = 0;
            room.step();
            let b = room.sim.body(h);
            if at < 0 && (b.vx <= 0.0 || b.vy >= 0.0) {
                at = t;
            }
            if at >= 0 {
                ox = ox.max(-b.vx);
                oy = oy.max(b.vy);
                if t - at > 60 {
                    break;
                }
            }
        }
        (ox, oy)
    }

    /// the lab (prints; asserts nothing): `cargo test --lib rubbersoft::tests::lab -- --nocapture --test-threads=1`
    #[test]
    fn lab() {
        let speeds = [0.1, 0.25, 0.5, 1.0, 1.5, 2.0, 2.4, 2.6, 3.0, 4.0];
        let mut all = rubber_surfaces();
        all.push(Surf { name: "tile = (gravity)", map: right_wall(true, "rubber", true), at: (23.0 - 0.25 - R, 14.5), n: (-1.0, 0.0) });
        all.push(still_motor("rubber"));
        all.push(still_motor("bouncy"));
        all.push(Surf { name: "bumper post", map: box_map(false, &|rows, _| rows[7][18] = 'O'), at: (16.5, 7.5), n: (-1.0, 0.0) });
        all.push(Surf { name: "rubber crate", map: box_map(false, &|_, map| map["contraptions"] = json!([{ "id": "c", "kind": "crate", "x": 19.5, "y": 7.5, "mat": "rubber", "mass": 50 }])), at: (17.5, 7.5), n: (-1.0, 0.0) });
        all.push(Surf { name: "plain wall", map: box_map(false, &|_, _| {}), at: (23.0 - 0.25 - R, 7.5), n: (-1.0, 0.0) });
        for s in &all {
            for deg in [0.0, 30.0, 60.0] {
                for &sp in &speeds {
                    let a = hit(s, false, sp, deg);
                    let b = hit(s, true, sp, deg);
                    eprintln!("rubber-lab {:<20} {deg:>2} {sp:.2} | before in {:.3} out {:.3} | after in {:.3} out {:.3}", s.name, a.0, a.1, b.0, b.1);
                }
            }
        }
        for mat in ["rubber", "bouncy", "plain"] {
            let a = swept(mat, false);
            let b = swept(mat, true);
            eprintln!("rubber-swept {mat}: arm {:.3} before ball {:.3} after ball {:.3}", a.0, a.1, b.1);
        }
        for kind in ["tile", "tramp"] {
            for d in [0.0, 0.01, 0.05, 0.1, 0.2, 0.5, 1.0, 3.0] {
                let a = drop_on(false, d, kind);
                let b = drop_on(true, d, kind);
                eprintln!("rubber-drop {kind} {d}: before in {:.3} out {:.3} late {:.3} | after in {:.3} out {:.3} late {:.3}", a.0, a.1, a.2, b.0, b.1, b.2);
            }
        }
        for (gravity, gap) in [(false, 0.0), (false, 0.1), (false, 0.3), (false, 0.6), (false, 1.0), (true, 0.0), (true, 0.1), (true, 0.3)] {
            let a = key_into(false, gap, gravity);
            let b = key_into(true, gap, gravity);
            eprintln!("rubber-key {} {gap}: before first {:.3} late {:.4} swing {:.5} | after first {:.3} late {:.4} swing {:.5}", if gravity { "g" } else { "t" }, a.0, a.1, a.2, b.0, b.1, b.2);
        }
        for sp in [0.5, 1.0, 2.0, 3.0] {
            let a = corner(false, sp);
            let b = corner(true, sp);
            eprintln!("rubber-corner {sp}: before x {:.3} y {:.3} | after x {:.3} y {:.3}", a.0, a.1, b.0, b.1);
        }
    }

    const RUBBER: f64 = 0.85;
    const THRESH: f64 = 2.5;

    /// rubber-soft: every still rubber surface (the tile, wallMat on a wall, a corner tile's slope, drawn walls straight
    /// and slanted, a round wall piece, a fixed block; the tile on a gravity map too) bounces a slow hit at the rubber's
    /// bounce from SOFT_MIN to the threshold, head-on and at 30 and 60 degrees, where it stopped dead before (control:
    /// rubberSoft 0, the old way); a fast hit (in at 2.6 or more along the normal) is the same to the bit either way
    #[test]
    fn rubber_soft_at_a_crawl() {
        let mut all = rubber_surfaces();
        all.push(Surf { name: "tile = (gravity)", map: right_wall(true, "rubber", true), at: (23.0 - 0.25 - R, 14.5), n: (-1.0, 0.0) });
        let mut n = 0;
        for s in &all {
            // (a round piece, a block's corners and a gravity map's floor: head-on only, the probe's normal is the face's
            // there; a rolling ball on a gravity floor keeps a little less, its spin)
            let round = ["pillar piece", "fixed block", "tile = (gravity)"].contains(&s.name);
            let tol = if s.name == "tile = (gravity)" { 0.1 } else { 0.03 };
            for deg in if round { &[0.0][..] } else { &[0.0, 30.0, 60.0][..] } {
                let deg = *deg;
                for &sp in &[0.4, 0.5, 1.0, 1.5, 2.0, 2.4] {
                    let (vin, out) = hit(s, true, sp, deg);
                    let (vin0, out0) = hit(s, false, sp, deg);
                    assert_eq!(vin.to_bits(), vin0.to_bits(), "{} {deg} {sp}: the same way in", s.name);
                    if vin < SOFT_MIN {
                        continue;
                    }
                    assert!(out0 < 0.06, "{} {deg} {sp}: before, no bounce at {vin}: {out0}", s.name);
                    let want = (RUBBER * vin).min(THRESH * SOFT_CAP);
                    assert!((out - want).abs() < 0.03 + tol * vin, "{} {deg} {sp}: in {vin} out {out}, want {want}", s.name);
                    n += 1;
                }
                // (fast: in at over 2.6 along the normal, Box2D's own bounce, the same to the bit)
                let fast = if s.name == "tile = (gravity)" { 4.0 } else { 3.0 / crate::jsmath::cos(deg.to_radians()) };
                for sp in [fast, fast + 2.0] {
                    let (vin, _) = hit(s, false, sp, deg);
                    assert!(vin > 2.6, "{} {deg} {sp}: not fast, in {vin}", s.name);
                    assert_eq!(trace(s, true, sp, deg), trace(s, false, sp, deg), "{} {deg} fast {sp}", s.name);
                }
            }
        }
        assert!(n >= 80, "{n} soft rubber bounces checked");
        // (a plain wall: the same to the bit at every speed)
        let plain = Surf { name: "plain wall", map: box_map(false, &|_, _| {}), at: (23.0 - 0.25 - R, 7.5), n: (-1.0, 0.0) };
        for deg in [0.0, 30.0, 60.0] {
            for sp in [0.25, 1.0, 2.0, 3.0, 6.0] {
                assert_eq!(trace(&plain, true, sp, deg), trace(&plain, false, sp, deg), "plain {deg} {sp}");
            }
        }
    }

    /// rubber-soft: held against rubber by a key (top-down, and on a gravity map's floor) it is the same to the bit as
    /// before (the pressed contact never bounces); rolled in under a held key it bounces once at the rubber's bounce,
    /// then settles (still, within 0.003 tiles); dropped on a rubber floor it bounces, then settles
    #[test]
    fn rubber_soft_settles() {
        for gravity in [false, true] {
            let a = key_into(true, 0.0, gravity);
            let b = key_into(false, 0.0, gravity);
            assert!(a.1.to_bits() == b.1.to_bits() && a.2.to_bits() == b.2.to_bits(), "held {gravity}: {a:?} before {b:?}");
        }
        for (gravity, gaps) in [(false, &[0.1, 0.3, 0.6, 1.0][..]), (true, &[0.1, 0.3][..])] {
            for &gap in gaps {
                let (first, late, swing) = key_into(true, gap, gravity);
                let (first0, _, _) = key_into(false, gap, gravity);
                assert!(first > 0.3 && first0 < 0.06, "key in {gravity} from {gap}: first bounce {first} (before {first0})");
                assert!(swing < 0.003 && late < if gravity { 0.12 } else { 0.06 }, "key in {gravity} from {gap}: still bouncing at {late} across {swing}");
            }
        }
        for d in [0.0, 0.01, 0.05, 0.1, 0.2] {
            let (vin, out, late) = drop_on(true, d, "tile");
            let (_, out0, _) = drop_on(false, d, "tile");
            assert!(late < 0.06, "dropped {d} (in {vin}, out {out}): still hopping at {late}");
            if vin >= SOFT_MIN {
                assert!(out > 0.7 * vin && out0 < 0.06, "dropped {d}: in {vin} out {out} (before {out0})");
            }
        }
    }

    /// rubber-soft: a repeat on rubber is a hit on the same face: a ball bounced off the right wall that rolls on to a
    /// rubber wall facing it within the streak gets the rubber's full bounce there (not the repeat's half); one that
    /// comes back to the same wall under a held key gets the repeat's (the settles test)
    #[test]
    fn rubber_soft_other_wall_full() {
        let hits = two_walls();
        assert!(hits.len() >= 2, "two walls met: {hits:?}");
        for (k, (vin, out)) in hits.iter().take(2).enumerate() {
            assert!((out - RUBBER * vin).abs() < 0.03 + 0.03 * vin, "hit {k}: in {vin} out {out} ({hits:?})");
        }
        // (the planted bug: the repeat by body alone gives the second wall half)
        super::super::softbounce::BY_BODY.with(|o| o.set(true));
        let planted = two_walls();
        super::super::softbounce::BY_BODY.with(|o| o.set(false));
        assert!((planted[1].1 - 0.5 * planted[1].0).abs() < 0.03 + 0.03 * planted[1].0, "the plant: {planted:?}");
    }
    /// two rubber walls facing each other 3 tiles apart, the ball sent at the right one at 2.2: each hit's (speed in,
    /// speed out) in x
    fn two_walls() -> Vec<(f64, f64)> {
        let map = box_map(false, &|rows, _| {
            for y in 1..15 {
                rows[y][23] = '=';
                rows[y][19] = '=';
            }
        });
        let (mut room, i) = room_of(&map, true);
        place(&mut room, i, 23.0 - R - 0.25, 7.5, 2.2, 0.0);
        let h = room.players[i].h;
        let (mut hits, mut prev) = (vec![], room.sim.body(h).vx);
        for _ in 0..170 {
            room.players[i].keys = 0;
            room.step();
            let v = room.sim.body(h).vx;
            if prev.signum() != v.signum() && prev != 0.0 {
                hits.push((prev.abs(), v.abs()));
            }
            prev = v;
        }
        hits
    }

    /// rubber-soft: a motor's arm standing still (a kinematic body) bounces a slow hit at its material's bounce (rubber
    /// 0.85, bouncy the map's 1.5), where before it stopped dead; a turning rubber motor sends a ball it sweeps into off
    /// faster than the arm (before: at about the arm's own speed)
    #[test]
    fn rubber_soft_moving_walls() {
        for (mat, e) in [("rubber", RUBBER), ("bouncy", 1.5)] {
            let s = still_motor(mat);
            for &sp in &[0.5, 1.0, 1.5, 2.0] {
                let (vin, out) = hit(&s, true, sp, 0.0);
                let (_, out0) = hit(&s, false, sp, 0.0);
                let want = (e * vin).min(THRESH * SOFT_CAP);
                assert!(out0 < 0.06 && (out - want).abs() < 0.05 + 0.03 * vin, "{mat} {sp}: in {vin} out {out} want {want} (before {out0})");
            }
        }
        let (arm, after) = swept("rubber", true);
        let (_, before) = swept("rubber", false);
        assert!(after > before + 0.5 * arm && after > 1.5 * arm, "swept: arm {arm} ball before {before} after {after}");
    }

    // ---- the page's predictor (room_rs.wasm is this code): a slow rubber hit replayed after snapshots ends on the
    // room's bits, as bouncy-soft's M2; and it plays the rule only when its room says so (phys.rubberSoft)
    use super::super::predict::Pred;
    const T0: u32 = 1000;
    const N: usize = 150;
    type St = [u64; 6];
    fn bits(b: &crate::sim::Body) -> St {
        [b.px.to_bits(), b.py.to_bits(), b.angle.to_bits(), b.vx.to_bits(), b.vy.to_bits(), b.w.to_bits()]
    }
    /// the room: the ball sent into `s` at `speed` (head-on), no key; before the first step and after each of N
    fn room_run(s: &Surf, on: bool, speed: f64) -> Vec<St> {
        let (mut room, i) = room_of(&s.map, on);
        place(&mut room, i, s.at.0, s.at.1, -s.n.0 * speed, -s.n.1 * speed);
        let h = room.players[i].h;
        let mut out = vec![bits(room.sim.body(h))];
        for _ in 0..N {
            room.players[i].keys = 0;
            room.step();
            out.push(bits(room.sim.body(h)));
        }
        out
    }
    fn open(s: &Surf, on: bool) -> Pred {
        let mut p = Pred::open(&s.map, &base_of(&s.map, on));
        assert_eq!(p.room.sim.rubber_soft, on);
        p.ball(1, 1);
        p
    }
    fn put(p: &mut Pred, s: &St) {
        let v = s.map(f64::from_bits);
        p.set(1, true, v[0], v[1], v[2], v[3], v[4], v[5]);
        p.keys(1, 0, 0);
    }
    fn at(p: &Pred) -> St {
        bits(p.room.sim.body(p.room.players[0].h))
    }
    /// the page: after each tick t the ball put back where the room had it `lag` ticks before and the ticks since
    /// replayed; the first tick whose end is not the room's, to the bit
    fn page_run(s: &Surf, on: bool, srv: &[St], lag: usize) -> Option<usize> {
        let mut p = open(s, on);
        for t in 1..=N {
            let k0 = t.saturating_sub(lag).max(1);
            put(&mut p, &srv[k0 - 1]);
            for k in k0..=t {
                p.step(T0 + k as u32, 1);
            }
            if at(&p) != srv[t] {
                return Some(t);
            }
        }
        None
    }

    /// rubber-soft in the predictor: a slow hit on rubber (the tile, a slope, a pillar, a still motor) replayed from 1, 2,
    /// 4, 6 and 8 ticks back on every tick ends on the room's bits; control: with nothing put back it differs
    #[test]
    fn pred_rubber_hit_replays_as_the_room() {
        let mut list: Vec<Surf> = rubber_surfaces().into_iter().filter(|s| ["tile =", "corner tile slope", "pillar piece"].contains(&s.name)).collect();
        list.push(still_motor("rubber"));
        for s in &list {
            for speed in [0.5, 1.0, 2.0] {
                let srv = room_run(s, true, speed);
                let out = srv.iter().map(|b| f64::from_bits(b[3]) * s.n.0 + f64::from_bits(b[4]) * s.n.1).fold(0.0, f64::max);
                assert!(out > 0.3 && out < 2.5, "{} {speed}: the room's bounce {out}", s.name);
                for lag in [1, 2, 4, 6, 8] {
                    assert_eq!(page_run(s, true, &srv, lag), None, "{} {speed} lag {lag}: the replay left the room's path", s.name);
                    super::super::predict_soft::NO_BACK.with(|o| o.set(true));
                    let off = page_run(s, true, &srv, lag);
                    super::super::predict_soft::NO_BACK.with(|o| o.set(false));
                    assert!(off.is_some(), "{} {speed} lag {lag}: the control saw nothing", s.name);
                }
            }
        }
    }

    /// rubber-soft's switch: a page told the room plays it (rubberSoft 1) predicts a new room to the bit, and a page told
    /// nothing (rubberSoft 0) an old room to the bit, at every lag; crossed (an old page's rule on a new room, or the
    /// reverse) the slow hit differs, which is why the page waits for RoomInfo.rs
    #[test]
    fn pred_rubber_follows_the_room() {
        let s = rubber_surfaces().into_iter().next().unwrap();
        for speed in [0.5, 1.5] {
            for on in [true, false] {
                let srv = room_run(&s, on, speed);
                for lag in [1, 4, 8] {
                    assert_eq!(page_run(&s, on, &srv, lag), None, "rule {on} {speed} lag {lag}");
                }
                assert!(page_run(&s, !on, &srv, 1).is_some(), "rule {on} {speed}: the page on the other rule saw nothing");
            }
        }
        // (the room says so: RoomInfo.rs on a rubber map from a room playing it, none from one that doesn't, none on a
        // map without rubber)
        let info = |r: &Room| crate::session::room_info("r", r, "local", None);
        assert_eq!(info(&room_of(&s.map, true).0)["rs"], json!(1));
        assert!(info(&room_of(&s.map, false).0).get("rs").is_none());
        assert!(info(&room_of(&box_map(false, &|_, _| {}), true).0).get("rs").is_none());
    }
}
