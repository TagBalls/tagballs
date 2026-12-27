//! Landings through the page's replays (pred-land-bounce; the feel audit's freefall Classic 80 tag-by-you and
//! after-carrier-pop rows, FEEL-CHASE-13KB A.2). Tests only. A ball dropped in a Room onto a floor, a slope, another
//! ball or an enemy carrying its flag, and the page's predictor put back a few ticks before on every tick and
//! replayed, as the page does after every snapshot (client.ts reconcile: every ball set as the snapshot has it, alive
//! or not, your JumpState of then, the footing of then for the first replayed step). The replay's end against the
//! Room's ball at that tick.
//!
//! What the audit saw was not a landing on a floor: the scene drops your ball 2 tiles onto the enemy carrier, your
//! touch pops it, and the pop's shove sends your ball back up. The page cannot know the pop before the snapshot that
//! has it; from that snapshot on its replays must be the room's. They were not: the first replayed step took the
//! page's own word for your footing after the tick before (on a ball, noted while that ball was still in the page's
//! world), landed your ball on nothing and stopped the bounce (predict_grav.rs pred_gone_under).
use super::{footing_of, jump_out, GRAV_ROW, NO_GONE};
use crate::room::predict::Pred;
use crate::room::{base, FeatKind, Room, PHASE_PLAYING};
use crate::sim::{Kind, KEY_DOWN, KEY_RIGHT, KEY_UP};
use serde_json::{json, Value};

const R: f64 = 0.475;
const W: usize = 24;
const H: usize = 12;
/// where a ball rests on the lab's floor
const FLOOR: f64 = (H - 1) as f64 - R;
/// how far a replay's end may be from the Room's ball (tiles: 0.004 px)
const TOL: f64 = 0.0001;
/// a tile on the screen (constants.ts TILE_PX), for the lines
const PX: f64 = 40.0;
/// pred_land_on_a_popped_carrier's control: at least this far off (tiles, 1.6 px) counts as the old reading seen
const CTL_SEEN: f64 = 0.04;
const LAGS: [usize; 5] = [1, 2, 4, 6, 8];

/// a script: the lab's own tiles (x, y, char) and wall materials, your ball's start (x, y, vx, vy), the keys held at
/// each tick, another ball at rest (x, y), whether that ball is an enemy carrying your flag, how many ticks
#[derive(Clone)]
struct Sc {
    name: String,
    tiles: Vec<(usize, usize, char)>,
    mats: Vec<(usize, usize, &'static str)>,
    at: (f64, f64, f64, f64),
    keys: fn(usize) -> u32,
    other: Option<(f64, f64)>,
    carrier: bool,
    n: usize,
}
fn none(_: usize) -> u32 {
    0
}
fn down(_: usize) -> u32 {
    KEY_DOWN
}
fn right(_: usize) -> u32 {
    KEY_RIGHT
}
fn up(_: usize) -> u32 {
    KEY_UP
}
/// right into the wall, up let go and pressed again as the ball reaches it (a wall kick), then no key
fn kick(k: usize) -> u32 {
    match k {
        0..=7 => KEY_RIGHT | KEY_UP,
        8..=11 => KEY_RIGHT,
        12..=20 => KEY_RIGHT | KEY_UP,
        _ => 0,
    }
}
fn sc(name: &str, at: (f64, f64, f64, f64), keys: fn(usize) -> u32) -> Sc {
    Sc { name: name.into(), tiles: vec![], mats: vec![], at, keys, other: None, carrier: false, n: 150 }
}

/// the lab: a 24 by 12 box at gravity 10 (the audit's freefall), the spawns on the floor at the left, feel `feel`
fn lab(s: &Sc, feel: u32) -> (Value, Value) {
    let mut g: Vec<Vec<char>> = (0..H).map(|y| (0..W).map(|x| if y == 0 || y == H - 1 || x == 0 || x == W - 1 { '#' } else { '.' }).collect()).collect();
    g[H - 2][1] = 'r';
    g[H - 2][2] = 'b';
    if s.carrier {
        g[2][2] = 'R';
        g[2][W - 3] = 'B';
    }
    for &(x, y, c) in &s.tiles {
        g[y][x] = c;
    }
    let rows: Vec<String> = g.into_iter().map(|r| r.into_iter().collect()).collect();
    let mut map = json!({ "id": "land-lab", "name": "Land lab", "author": "test", "mode": "ctf", "gravity": 10, "tiles": rows });
    if !s.mats.is_empty() {
        let mut m = serde_json::Map::new();
        for &(x, y, mat) in &s.mats {
            m.insert(format!("{x},{y}"), json!(mat));
        }
        map["wallMat"] = Value::Object(m);
    }
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
    b["phys"]["gravityFeel"] = feel.into();
    (map, b)
}
fn place(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
    let h = room.players[i].h;
    room.sim.set_transform(h, x, y, 0.0);
    room.sim.set_velocity(h, vx, vy);
    room.sim.set_angular_velocity(h, 0.0);
    let p = &mut room.players[i];
    (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
}

/// the Room after a tick: the tick it played, each ball's body to the bit (yours first) and whether it is alive, your
/// JumpState and footing, and a line of what the step left (the trace)
#[derive(Clone)]
struct Tick {
    tick: u32,
    balls: Vec<[u64; 6]>,
    alive: Vec<bool>,
    jump: Vec<f64>,
    foot: (bool, bool, f64),
    line: String,
}
fn bits(b: &crate::sim::Body) -> [u64; 6] {
    [b.px.to_bits(), b.py.to_bits(), b.angle.to_bits(), b.vx.to_bits(), b.vy.to_bits(), b.w.to_bits()]
}
/// the trace's line: the ball, its landing state, and every contact of its body as the room keeps it
fn line(r: &Room, i: usize) -> String {
    let h = r.players[i].h;
    let b = r.sim.body(h);
    let j = &r.players[i].gj.jump;
    let mut s = format!("y {:.5} vy {:+.4} vx {:+.4} w {:+.3} | af {} lw {} coy {} rising {} air {} gn {} |", b.py, b.vy, b.vx, b.w, j.af, j.lw, j.coy, j.rising as u8, j.air as u8, j.gn as u8);
    for (o, a, c) in r.contacts_of(h) {
        let k = match r.sim.shapes.get(o as usize).and_then(|x| x.as_ref()).map(|x| x.kind) {
            Some(Kind::Ball) => "ball",
            Some(Kind::Wall) => "wall",
            _ => "other",
        };
        let ny = if a { c.ny } else { -c.ny };
        s += &format!(" [{k} {o} touch {} on {} n {} toi {} rest {:.2} ny {:+.2} sep {:+.5}]", c.touching as u8, c.enabled as u8, c.count, c.toi_prev as u8, c.restitution, ny, c.sep[0]);
    }
    s
}
/// the Room's own run (a server's steps): the state the page starts from (after one tick with no key: the world still
/// has the spawn's floor contact in the first tick after a move) and after each of the script's ticks; the balls' ids
fn room_run(s: &Sc, feel: u32) -> (Vec<Tick>, Vec<u8>) {
    let (map, mut b) = lab(s, feel);
    let two = s.other.is_some();
    let tb: u8 = if s.carrier { 2 } else { 1 };
    b["players"] = if two { json!([{ "name": "A", "team": 1 }, { "name": "B", "team": tb }]) } else { json!([{ "name": "A", "team": 1 }]) };
    let teams: Vec<u8> = if two { vec![1, tb] } else { vec![1] };
    let mut room = Room::from_map(&map, &b, &teams).expect("map engine");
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
    let mut idx = vec![room.players.iter().position(|p| p.name == "A").unwrap()];
    if two {
        idx.push(room.players.iter().position(|p| p.name == "B").unwrap());
    }
    if let Some((x, y)) = s.other {
        place(&mut room, idx[1], x, y, 0.0, 0.0);
        if s.carrier {
            let fi = room.feats.iter().position(|f| matches!(f.kind, FeatKind::Flag) && f.team == 1).expect("your flag");
            room.grab(idx[1], fi);
            assert!(room.players[idx[1]].carrying >= 0, "the other ball carries");
        }
        // (the other ball settles where it is and its grab shield runs out, your ball out of its way)
        place(&mut room, idx[0], 3.5, FLOOR, 0.0, 0.0);
        for _ in 0..40 {
            room.step();
        }
    }
    place(&mut room, idx[0], s.at.0, s.at.1, s.at.2, s.at.3);
    for &i in &idx {
        room.players[i].keys = 0;
    }
    room.step();
    let ids: Vec<u8> = idx.iter().map(|&i| room.players[i].id).collect();
    let order: Vec<u8> = room.players.iter().filter(|p| p.h >= 0).map(|p| p.id).collect();
    let snap = |room: &Room| {
        let mut jump = vec![];
        jump_out(&room.players[idx[0]].gj.jump, &mut jump);
        let f = footing_of(room, room.players[idx[0]].h, &order);
        let alive = idx.iter().map(|&i| room.players[i].alive && room.sim.body(room.players[i].h).active).collect();
        // (the room's footing as the page would note it: on something, or on a ball)
        Tick { tick: room.tick, balls: idx.iter().map(|&i| bits(room.sim.body(room.players[i].h))).collect(), alive, jump, foot: (f.0 || f.2 != 0, f.1 || f.3 != 0, f.4), line: line(room, idx[0]) }
    };
    let mut out = vec![snap(&room)];
    for k in 1..=s.n {
        room.players[idx[0]].keys = (s.keys)(k);
        room.step();
        out.push(snap(&room));
    }
    (out, ids)
}

/// whose JumpState and footing a replay starts from: the Room's of that tick (what a page that had predicted every
/// tick right would hold), or the page's own from its last pass over that tick (client.ts jumpHist and groundHist:
/// what the page does hold; they differ where the page could not know what the room did, a ball popped under yours)
#[derive(Clone, Copy, PartialEq, Debug)]
enum Hist {
    Room,
    Page,
}
/// your ball's footing as the page keeps it after a step (rustPredictGrav.ts footing: on something, or on a ball
/// still in its world), and its JumpState
fn page_foot(p: &Pred, id: u8) -> ((bool, bool, f64), Vec<f64>) {
    let rows = p.grav_rows();
    let order: Vec<u8> = rows.chunks_exact(GRAV_ROW).map(|r| r[0] as u8).collect();
    let on_ball = |mask: f64| (0..52).any(|k| (mask as u64 >> k) & 1 != 0 && order.get(k).and_then(|&o| p.room.players.iter().find(|q| q.id == o)).is_some_and(|q| q.h >= 0 && p.room.sim.body(q.h).active));
    let r = rows.chunks_exact(GRAV_ROW).find(|r| r[0] == id as f64);
    let foot = r.map_or((false, false, 0.0), |r| (r[4] != 0.0 || on_ball(r[7]), r[5] != 0.0 || on_ball(r[8]), r[6]));
    let mut jump = vec![];
    jump_out(&p.room.players.iter().find(|q| q.id == id).unwrap().gj.jump, &mut jump);
    (foot, jump)
}

/// what a page run found against the Room: the furthest a replay ended from the Room's ball (tiles) and at which tick,
/// the first tick a replay's end was not the Room's body to the bit, how many replays ended further than TOL and
/// their distances' sum; of those, the ones that started from a snapshot that already had the other ball popped
/// (`late`: the page knew, so they are the predictor's own), and the trace of the first of them (or of the first
/// replay off: the replay's steps, the page's line and the Room's)
#[derive(Debug, Default)]
struct Found {
    far: f64,
    far_at: usize,
    bits: Option<usize>,
    off: usize,
    sum: f64,
    late: usize,
    late_sum: f64,
    late_far: f64,
    trace: Vec<String>,
}
/// the page against the Room. `lag` 0: stepped straight through. Else a snapshot of every `every`th tick (the ticks
/// `phase` past a multiple) reaches the page `lag` ticks late: at each tick, when a newer one is in, every ball is put
/// back where the Room had it at that tick (alive or not, as the snapshot says), with your JumpState and footing of
/// then (`hist`: whose) and the ticks since replayed; with none new the page steps on. No replay starts at the first
/// tick: the page has no footing and no contacts from before its first step
fn page_run(s: &Sc, feel: u32, want: &[Tick], ids: &[u8], lag: usize, hist: Hist, every: usize, phase: usize) -> Found {
    let (map, base) = lab(s, feel);
    let mut p = Pred::open(&map, &base);
    for (k, &id) in ids.iter().enumerate() {
        p.ball(id, if k == 1 && s.carrier { 2 } else { 1 });
    }
    let popped = want.iter().position(|w| w.alive.iter().any(|a| !a)).unwrap_or(usize::MAX);
    let mut f = Found::default();
    // (the page's own JumpState and footing after its last pass over each tick)
    let mut own: Vec<Option<((bool, bool, f64), Vec<f64>)>> = vec![None; s.n + 1];
    let put = |p: &mut Pred, st: &Tick, foot: Option<(bool, bool, f64)>, jump: &[f64]| {
        for (k, &id) in ids.iter().enumerate() {
            let v = st.balls[k].map(f64::from_bits);
            p.set(id, st.alive[k], v[0], v[1], v[2], v[3], v[4], v[5]);
        }
        p.jump(ids[0], jump);
        let ft = foot.unwrap_or_default();
        p.ground_hint(ids[0], foot.is_some(), ft.0, ft.1, ft.2);
    };
    put(&mut p, &want[0], None, &want[0].jump);
    let mut last = 0;
    for t in 1..=s.n {
        // (the newest snapshot in by now: of tick t - 1 - lag at the latest)
        let newest = if lag == 0 || t < lag + 2 { 0 } else { let q = t - 1 - lag; q.saturating_sub((q + every - phase % every) % every) };
        let from = if newest > last && newest >= 1 { newest } else { 0 };
        if from > 0 {
            last = from;
            let st = &want[from];
            let (foot, jump) = match (hist, &own[from]) {
                (Hist::Page, Some(o)) => o.clone(),
                _ => (st.foot, st.jump.clone()),
            };
            put(&mut p, st, Some(foot), &jump);
        }
        let k0 = if from > 0 { from + 1 } else { t };
        let mut tr = vec![format!("  replay ending at tick {t}, from tick {} (room): {}", k0 - 1, want[k0 - 1].line)];
        for k in k0..=t {
            for (n, &id) in ids.iter().enumerate() {
                p.keys(id, if n == 0 { (s.keys)(k) } else { 0 }, 0);
            }
            p.step(want[k].tick, PHASE_PLAYING);
            own[k] = Some(page_foot(&p, ids[0]));
            tr.push(format!("  tick {k} page: {} foot {:?}", line(&p.room, 0), own[k].as_ref().unwrap().0));
            tr.push(format!("  tick {k} room: {} foot {:?}", want[k].line, want[k].foot));
        }
        let b = bits(p.room.sim.body(p.room.players[0].h));
        let w = &want[t].balls[0];
        if b != *w && f.bits.is_none() {
            f.bits = Some(t);
        }
        let d = (f64::from_bits(b[0]) - f64::from_bits(w[0])).hypot(f64::from_bits(b[1]) - f64::from_bits(w[1]));
        if d > f.far {
            f.far = d;
            f.far_at = t;
        }
        if d > TOL {
            f.off += 1;
            f.sum += d;
            let late = last >= popped;
            if late {
                f.late += 1;
                f.late_sum += d;
                f.late_far = f.late_far.max(d);
            }
            if f.trace.is_empty() || (late && f.late == 1) {
                f.trace = tr;
            }
        }
    }
    f
}

/// drops onto the plain floor and onto a slope (a wall corner, its face rising to the right): 1, 2, 3 and 5 tiles,
/// no key and the fall key held, a drop with speed along the floor, with Right held, with the jump key held
fn drops() -> Vec<Sc> {
    let mut v = vec![];
    for d in [1.0, 2.0, 3.0, 5.0] {
        for (kn, keys) in [("no key", none as fn(usize) -> u32), ("down held", down)] {
            v.push(sc(&format!("floor {d} tiles, {kn}"), (12.5, FLOOR - d, 0.0, 0.0), keys));
            let mut s = sc(&format!("slope {d} tiles, {kn}"), (14.5, FLOOR - d, 0.0, 0.0), keys);
            s.tiles = vec![(14, H - 2, '3'), (15, H - 2, '#')];
            v.push(s);
        }
    }
    v.push(sc("floor 2 tiles, moving right", (8.5, FLOOR - 2.0, 3.0, 0.0), none));
    v.push(sc("floor 2 tiles, right held", (8.5, FLOOR - 2.0, 0.0, 0.0), right));
    v.push(sc("floor 2 tiles, up held", (12.5, FLOOR - 2.0, 0.0, 0.0), up));
    v.push(sc("floor 0.5 tiles, no key", (12.5, FLOOR - 0.5, 0.0, 0.0), none));
    v
}
/// onto an enemy carrying your flag, at rest on the floor: your touch pops it (the audit's scene: 2.05 tiles, dead
/// centre, no key)
fn carriers() -> Vec<Sc> {
    let mut v = vec![];
    for (d, x, kn, keys) in [(2.05, 12.5, "no key", none as fn(usize) -> u32), (2.05, 12.5, "down held", down), (1.0, 12.5, "no key", none), (3.0, 12.5, "no key", none), (5.0, 12.5, "no key", none), (2.0, 12.8, "off centre, no key", none), (2.0, 12.8, "off centre, down held", down)] {
        let mut s = sc(&format!("carrier {d} tiles, {kn}"), (x, FLOOR - 2.0 * R - d, 0.0, 0.0), keys);
        s.other = Some((12.5, FLOOR));
        s.carrier = true;
        v.push(s);
    }
    v
}
/// the same class next door: a bouncy, a sticky, an icy and a rubber floor, a teammate's ball (no pop), a landing out
/// of a wall kick, a respawn's small drop (a spawn's middle is 0.025 tiles over where a ball rests)
fn neighbours() -> Vec<Sc> {
    let mut v = vec![];
    for mat in ["bouncy", "sticky", "ice", "rubber"] {
        let mut s = sc(&format!("{mat} floor 2 tiles, no key"), (12.5, FLOOR - 2.0, 0.0, 0.0), none);
        s.mats = (1..W - 1).map(|x| (x, H - 1, mat)).collect();
        v.push(s);
    }
    for (kn, keys) in [("no key", none as fn(usize) -> u32), ("down held", down)] {
        let mut s = sc(&format!("teammate's ball 2 tiles, {kn}"), (12.56, FLOOR - 2.0 * R - 2.0, 0.0, 0.0), keys);
        s.other = Some((12.5, FLOOR));
        v.push(s);
    }
    v.push(sc("wall kick then the floor", ((W - 1) as f64 - R - 0.6, FLOOR - 2.5, 4.0, -3.0), kick));
    v.push(sc("respawn drop 0.025 tiles", (12.5, FLOOR - 0.025, 0.0, 0.0), none));
    v.push(sc("drop 0.1 tiles", (12.5, FLOOR - 0.1, 0.0, 0.0), none));
    v
}

/// PRED_LAND_TRACE=<part of a script's name> (and PRED_LAND_LAG=<n>): that run's kept replay, step by step
fn show(s: &Sc, feel: u32, lag: usize, what: &str, f: &Found) {
    let on = std::env::var("PRED_LAND_TRACE").ok().is_some_and(|x| s.name.contains(x.as_str())) && std::env::var("PRED_LAND_LAG").ok().map_or(true, |l| l == lag.to_string());
    if on && !f.trace.is_empty() {
        eprintln!("pred-land trace: feel {feel} {} lag {lag} {what}\n{}", s.name, f.trace.join("\n"));
    }
}

/// a landing predicted through replays ends where the Room's does: every drop, on the floor and the slope, with and
/// without the fall key, put back 1 to 8 ticks before on every tick, under the first feel and this build's, from the
/// Room's JumpState and footing and from the page's own. (Passes before pred-land-bounce too, measured 0.000000
/// tiles at every lag, box: a landing on a floor was never the audit's miss.)
#[test]
fn pred_land_replays_as_the_room() {
    let mut bad = vec![];
    let mut runs = 0;
    for feel in [1, crate::room::gravfeel::FEEL] {
        for s in drops() {
            let (want, ids) = room_run(&s, feel);
            let fell = want.iter().map(|w| f64::from_bits(w.balls[0][4])).fold(0.0, f64::max);
            assert!(fell > 2.0, "feel {feel} {}: the room's ball fell ({fell:.2})", s.name);
            let st = page_run(&s, feel, &want, &ids, 0, Hist::Room, 1, 0);
            let mut far = st.far;
            for hist in [Hist::Room, Hist::Page] {
                for lag in LAGS {
                    let f = page_run(&s, feel, &want, &ids, lag, hist, 1, 0);
                    runs += 1;
                    far = far.max(f.far);
                    if f.far > TOL {
                        bad.push(format!("feel {feel} {} lag {lag} {hist:?}: {:.5} tiles at tick {}, {} replays off", s.name, f.far, f.far_at, f.off));
                        show(&s, feel, lag, "", &f);
                    }
                }
            }
            eprintln!("pred-land feel {feel} {}: fell at up to {fell:.2}; furthest replay end {far:.6} tiles; stepped straight to the bit: {}", s.name, st.bits.is_none());
        }
    }
    eprintln!("pred-land drops: {runs} runs, {} off", bad.len());
    assert!(bad.is_empty(), "replays of a landing left the room in {} of {runs} runs:\n{}", bad.len(), bad.join("\n"));
}

/// the audit's miss: your ball lands on an enemy carrier and your touch pops it. Until the snapshot with the pop is
/// in, the page cannot know (its replays end off the Room, `lag` + 1 of them at most: not the predictor's to fix).
/// Every replay from a snapshot that has the pop ends on the Room's ball, at every lag, under both feels. Control
/// (the footing and the kept contacts read as before): with no key held and a bounce under 3 tiles/s (a drop of up to
/// about 4 tiles), 6 of those replays end off the Room at every lag, the worst 3.2 px at 1 tick to 14.5 px at 8
/// (measured, box). The control's bar is CTL_SEEN: gravity feel 6 (ball-stand: two balls meet at their surfaces)
/// makes the off-centre landing's miss smaller, 6 replays off by at most 0.046 tiles (1.9 px) at lag 1 (box)
#[test]
fn pred_land_on_a_popped_carrier() {
    let mut bad = vec![];
    let (mut runs, mut seen) = (0, 0);
    for feel in [1, crate::room::gravfeel::FEEL] {
        for s in carriers() {
            let (want, ids) = room_run(&s, feel);
            let popped = want.iter().position(|w| !w.alive[1]).unwrap_or_else(|| panic!("feel {feel} {}: the room pops the carrier", s.name));
            let rose = want.iter().map(|w| -f64::from_bits(w.balls[0][4])).fold(0.0, f64::max);
            assert!(rose > 1.0, "feel {feel} {}: the room's ball bounced ({rose:.2})", s.name);
            let (mut l_on, mut l_off) = (String::new(), String::new());
            for lag in LAGS {
                let on = page_run(&s, feel, &want, &ids, lag, Hist::Page, 1, 0);
                NO_GONE.with(|o| o.set(true));
                let off = page_run(&s, feel, &want, &ids, lag, Hist::Page, 1, 0);
                NO_GONE.with(|o| o.set(false));
                runs += 1;
                l_on += &format!(" {lag}: {} late ({:.2} px), {} early", on.late, on.late_far * PX, on.off - on.late);
                l_off += &format!(" {lag}: {} late (sum {:.1} px, most {:.2})", off.late, off.late_sum * PX, off.late_far * PX);
                if on.late > 0 || on.off - on.late > lag + 1 {
                    bad.push(format!("feel {feel} {} lag {lag}: {} replays from a snapshot with the pop end off the room (most {:.5} tiles), {} off in all", s.name, on.late, on.late_far, on.off));
                    show(&s, feel, lag, "", &on);
                }
                show(&s, feel, lag, "control", &off);
                if off.late >= 5 && off.late_far > CTL_SEEN {
                    seen += 1;
                }
                // (a bounce of FEEL_STICK or more is no rebound to the landing rule: the 5 tile drop's, 3.3 tiles/s)
                if s.name.ends_with("no key") && rose < 2.9 {
                    assert!(off.late >= 5 && off.late_far > CTL_SEEN, "feel {feel} {} lag {lag}: the control saw nothing: {} late, most {:.5}", s.name, off.late, off.late_far);
                }
            }
            eprintln!("pred-land feel {feel} {} (popped at tick {popped}, the room's ball rose at {rose:.2}), by lag:{l_on}", s.name);
            eprintln!("pred-land feel {feel} {} control, by lag:{l_off}", s.name);
        }
    }
    eprintln!("pred-land carriers: {runs} runs, {} off; the control off in {seen}", bad.len());
    assert!(bad.is_empty(), "replays from a snapshot that has the pop left the room in {} of {runs} runs:\n{}", bad.len(), bad.join("\n"));
}

/// the same with a snapshot missing: only every second tick's reaches the page, the pop's own tick among them or not.
/// Measured, a line each (the page's JumpState is its own, never on the wire: a replay that starts a tick after the
/// pop starts from the JumpState of the page's wrong pass)
#[test]
fn pred_land_carrier_snapshots_lost() {
    for feel in [1, crate::room::gravfeel::FEEL] {
        for s in carriers().into_iter().take(2) {
            let (want, ids) = room_run(&s, feel);
            for phase in [0, 1] {
                let mut l = String::new();
                for lag in LAGS {
                    let f = page_run(&s, feel, &want, &ids, lag, Hist::Page, 2, phase);
                    NO_GONE.with(|o| o.set(true));
                    let c = page_run(&s, feel, &want, &ids, lag, Hist::Page, 2, phase);
                    NO_GONE.with(|o| o.set(false));
                    l += &format!(" {lag}: {} late (sum {:.1} px), control {} ({:.1})", f.late, f.late_sum * PX, c.late, c.late_sum * PX);
                }
                eprintln!("pred-land lost feel {feel} {} every second snapshot (phase {phase}), by lag:{l}", s.name);
            }
        }
    }
}

/// the neighbours, measured, a line each; the ones with nothing popped must replay as the Room from the Room's state
#[test]
fn pred_land_neighbours() {
    let mut bad = vec![];
    for feel in [1, crate::room::gravfeel::FEEL] {
        for s in neighbours() {
            let (want, ids) = room_run(&s, feel);
            let st = page_run(&s, feel, &want, &ids, 0, Hist::Room, 1, 0);
            let mut l = String::new();
            for hist in [Hist::Room, Hist::Page] {
                l += &format!(" {hist:?}");
                for lag in LAGS {
                    let f = page_run(&s, feel, &want, &ids, lag, hist, 1, 0);
                    l += &format!(" {lag}: {:.2} px ({})", f.far * PX, f.off);
                    if f.far > TOL {
                        bad.push(format!("feel {feel} {} lag {lag} {hist:?}: {:.5} tiles at tick {}, {} replays off", s.name, f.far, f.far_at, f.off));
                        show(&s, feel, lag, "", &f);
                    }
                }
            }
            eprintln!("pred-land near feel {feel} {}: straight {:.6}; furthest replay end (replays off), by lag:{l}", s.name, st.far);
        }
    }
    eprintln!("pred-land neighbours off: {}\n{}", bad.len(), bad.join("\n"));
}
