//! portal-sit's recorded games (room-13s): a scripted two-person game on a lab map, written in the golden format as
//! `tb-rooms record` writes one (.inp, .inp.shapes.json, .golden), for the corpus's control game and for the replay
//! viewer. The blue ball (P1) parks on a one-way portal's exit, at its middle (covered) or 0.2 tiles off it (not
//! covered); then the red ball (P0) rolls into the entrance from the left or from above and comes out.
//!   PORTAL_SIT_OUT=<dir> cargo test --profile fast --bin tb-rooms portal_sit_record -- --ignored
//! writes sit-left, sit-above and sit-almost there; without PORTAL_SIT_OUT it only plays them and checks the outcome.
//! PORTAL_SIT_FRAMES=<dir> also writes each game's balls tick by tick (<name>.frames.json) for the replay viewer.
use crate::goldens::{self, Source, Tick};
use crate::room::Room;
use serde_json::{json, Value};

const W: usize = 24;
/// the entrance (4, 7), the exit (14, 7): one way, the exit a plain 'P' mark
const IN: (f64, f64) = (4.5, 7.5);
const OUT: (f64, f64) = (14.5, 7.5);

fn lab() -> Value {
    let mut rows: Vec<Vec<char>> = vec!["#".repeat(W).chars().collect()];
    for y in 1..15 {
        let mut r: Vec<char> = format!("#{}#", ".".repeat(W - 2)).chars().collect();
        match y {
            7 => {
                r[4] = 'p';
                r[14] = 'P';
            }
            2 => {
                r[2] = 'R';
                r[21] = 'B';
            }
            12 => {
                r[2] = 'r';
                r[21] = 'b';
            }
            _ => {}
        }
        rows.push(r);
    }
    rows.push("#".repeat(W).chars().collect());
    let tiles: Vec<String> = rows.into_iter().map(|r| r.into_iter().collect()).collect();
    json!({ "id": "portal-sit-lab", "name": "Portal sit lab", "author": "test", "mode": "ctf", "tiles": tiles, "oneWay": [[[4, 7], [14, 7]]] })
}

/// one axis's keys to stop at g: towards it until the braking distance (v^2 / 2a) reaches it, then against
fn axis(x: f64, v: f64, g: f64, tol: f64) -> i32 {
    let e = g - x;
    if e.abs() < tol && v.abs() < 0.03 {
        return 0;
    }
    let stop = v * v.abs() / (2.0 * 3.75);
    let left = e - stop;
    if left > tol * 0.5 { 1 } else if left < -tol * 0.5 { -1 } else { 0 }
}
fn keys_of(dx: i32, dy: i32) -> u32 {
    (if dx > 0 { 8 } else if dx < 0 { 4 } else { 0 }) | (if dy > 0 { 2 } else if dy < 0 { 1 } else { 0 })
}

struct Sit {
    ticks: u32,
    /// where P1 parks; P0's waypoints, then the way it rolls in
    park: (f64, f64),
    way: Vec<(f64, f64)>,
    push: (i32, i32),
    /// P0's waypoint now; ticks P1 has been parked; the tick P0 came out (and where)
    at: usize,
    parked: u32,
    out: Vec<Tick>,
    came: Option<(u32, f64, f64)>,
    sat: Option<(f64, f64)>,
    /// P1's last place and speed (a failure's message)
    p1: (f64, f64, f64, f64),
    /// every tick's balls for the replay viewer: [tick, [[id, team, x, y, vx, vy, alive]...]]
    frames: Vec<Value>,
}
impl Source for Sit {
    fn tick(&mut self, n: usize, _room: &mut Room) -> Option<Tick> {
        let t = n as u32;
        if t >= self.ticks {
            return None;
        }
        self.out.push(Tick { t, ..Default::default() });
        Some(Tick { t, ..Default::default() })
    }
    fn keys(&mut self, _n: usize, room: &Room, tk: &Tick) -> Vec<(u8, u32)> {
        let people: Vec<usize> = (0..room.players.len()).filter(|&i| room.players[i].bot.is_none() && !room.players[i].spare).collect();
        let mut out = vec![];
        self.frames.push(json!([tk.t, people.iter().filter(|&&i| room.players[i].h >= 0).map(|&i| { let p = &room.players[i]; let b = room.sim.body(p.h); json!([p.id, p.team, b.px, b.py, b.vx, b.vy, p.alive]) }).collect::<Vec<Value>>()]));
        for &i in &people {
            let p = &room.players[i];
            if p.h < 0 || !p.alive {
                out.push((p.id, 0));
                continue;
            }
            let b = room.sim.body(p.h);
            let k = if p.team == 2 {
                self.p1 = (b.px, b.py, b.vx, b.vy);
                // (P1: to its spot, then kept there)
                let (kx, ky) = (axis(b.px, b.vx, self.park.0, 0.02), axis(b.py, b.vy, self.park.1, 0.02));
                let still = (b.px - self.park.0).abs() < 0.03 && (b.py - self.park.1).abs() < 0.03;
                self.parked = if still { self.parked + 1 } else { 0 };
                // (it holds its spot the whole game, as a person sitting there does)
                keys_of(kx, ky)
            } else if self.came.is_some() {
                0
            } else if self.at < self.way.len() {
                // (P0: its waypoints; at the last, it waits for P1 to sit, then rolls in)
                let g = self.way[self.at];
                if (b.px - g.0).abs() < 0.15 && (b.py - g.1).abs() < 0.15 && b.vx.abs() + b.vy.abs() < 0.3 {
                    self.at += 1;
                }
                keys_of(axis(b.px, b.vx, g.0, 0.1), axis(b.py, b.vy, g.1, 0.1))
            } else if self.parked < 30 {
                let g = self.way[self.way.len() - 1];
                keys_of(axis(b.px, b.vx, g.0, 0.1), axis(b.py, b.vy, g.1, 0.1))
            } else {
                // (rolling in: along the way, the other axis held on the entrance's line)
                let (kx, ky) = if self.push.0 != 0 { (self.push.0, axis(b.py, b.vy, IN.1, 0.05)) } else { (axis(b.px, b.vx, IN.0, 0.05), self.push.1) };
                keys_of(kx, ky)
            };
            out.push((p.id, k));
        }
        // (P0 out of the portal: where, and where P1 was then)
        let red = people.iter().copied().find(|&i| room.players[i].team == 1);
        let blue = people.iter().copied().find(|&i| room.players[i].team == 2);
        if let (Some(r), Some(bl)) = (red, blue) {
            let (b0, b1) = (room.sim.body(room.players[r].h), room.sim.body(room.players[bl].h));
            match self.came {
                None if (b0.px - OUT.0).abs() < 1.6 && (b0.py - OUT.1).abs() < 1.6 => self.came = Some((tk.t, b0.px, b0.py)),
                // (P1 five ticks on: a shove has moved it by then)
                Some((t, ..)) if tk.t == t + 5 => self.sat = Some((b1.px, b1.py)),
                _ => {}
            }
        }
        if let Some(last) = self.out.last_mut() {
            last.keys = out.clone();
        }
        out
    }
}

/// (name, P1's spot, P0's waypoints, the way it rolls in, where P0 should come out: None, the exit's middle)
fn cases() -> Vec<(&'static str, (f64, f64), Vec<(f64, f64)>, (i32, i32), Option<(f64, f64)>)> {
    let d = 0.475 + 0.475 + crate::room::portalsit::SIT_GAP;
    vec![
        ("sit-left", OUT, vec![(1.5, 10.5), (1.5, IN.1)], (1, 0), Some((OUT.0 + d, OUT.1))),
        ("sit-above", OUT, vec![(1.5, 10.5), (1.5, 3.5), (IN.0, 3.5)], (0, 1), Some((OUT.0, OUT.1 + d))),
        ("sit-almost", (OUT.0, OUT.1 - 0.2), vec![(1.5, 10.5), (1.5, IN.1)], (1, 0), None),
    ]
}

#[test]
#[ignore]
fn portal_sit_record() {
    let dir = std::env::var("PORTAL_SIT_OUT").ok();
    for (name, park, way, push, want) in cases() {
        let env: Vec<(String, String)> = [("PEOPLE", "2"), ("TEAM", "1"), ("SEED", "1301")].iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        let (mut js, _) = crate::record::setup_def(lab(), name, &env, 700).expect("the lab's setup");
        crate::record::js_numbers(&mut js);
        let mut s = Sit { ticks: 700, park, way, push, at: 0, parked: 0, out: vec![], came: None, sat: None, p1: (0.0, 0.0, 0.0, 0.0), frames: vec![] };
        let rec = goldens::play_src(&mut s, &js, false);
        let (t, x, y) = s.came.unwrap_or_else(|| panic!("{name}: P0 never came out (ticks {}, waypoint {}, parked {}, P1 {:?}, keys {:?})", rec.per.len(), s.at, s.parked, s.p1, s.out.iter().rev().find(|t| !t.keys.is_empty()).map(|t| (t.t, t.keys.clone()))));
        let (sx, sy) = s.sat.unwrap();
        println!("{name}: P0 out at tick {t} at ({x:.4}, {y:.4}); P1 five ticks on at ({sx:.4}, {sy:.4})");
        // (the tick P0 is first seen out is the step after its trip: it has rolled on since, by its speed)
        // (P1 held within 0.03 of its spot: covered, it stays there; the shove moves it off at once)
        let moved = (sx - park.0).abs().max((sy - park.1).abs());
        match want {
            Some((wx, wy)) => assert!((x - wx).abs() < 0.2 && (y - wy).abs() < 0.2 && moved < 0.04, "{name}: beside the exit, near ({wx}, {wy}); P1 still"),
            None => assert!((x - OUT.0).abs() < 0.6 && (y - OUT.1).abs() < 0.6 && moved > 0.06, "{name}: the exit's middle, as before; P1 shoved"),
        }
        if let Ok(d) = std::env::var("PORTAL_SIT_FRAMES") {
            std::fs::write(format!("{d}/{name}.frames.json"), serde_json::to_string(&json!({ "map": lab(), "frames": s.frames })).unwrap()).unwrap();
        }
        if let Some(d) = &dir {
            let inp = format!("{d}/{name}.inp");
            std::fs::write(&inp, goldens::encode_inputs(&s.out)).unwrap();
            std::fs::write(format!("{inp}.shapes.json"), serde_json::to_string(&js).unwrap()).unwrap();
            let g = goldens::golden_of(&inp, true);
            assert!(g.open.per == rec.per && g.open.chains == rec.chains, "{name}: its replay is its play");
            std::fs::write(goldens::golden_path(&inp), goldens::encode(&g)).unwrap();
            println!("{name}: written {inp} ({} ticks), replay same", g.open.per.len());
        }
    }
}
