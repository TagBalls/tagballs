use super::predict::Pred;
use super::{base, PHASE_PLAYING};
use crate::sim::KEY_UP;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

const CONTACT: usize = 14;

fn lab() -> Value {
    let (w, h) = (40, 24);
    let mut tiles = vec!["#".repeat(w)];
    for y in 1..h - 1 {
        let mut r: Vec<char> = format!("#{}#", ".".repeat(w - 2)).chars().collect();
        if y == 2 {
            (r[2], r[w - 3]) = ('r', 'b');
        }
        if y == h - 3 {
            (r[2], r[w - 3]) = ('R', 'B');
        }
        tiles.push(r.into_iter().collect());
    }
    tiles.push("#".repeat(w));
    json!({ "id": "knock3d-lab", "name": "Knock lab", "author": "test", "mode": "ctf", "tiles": tiles })
}

/// the page's predictor on the lab, two balls (ids of teams 1 and 2); `space`: a Rapier 3D room's page (module switch
/// lock before pred_open, as RsPred.open with onespace)
fn page(space: bool) -> (Pred, [u8; 2]) {
    crate::engine::set_all3d_mode(if space { 2 } else { 0 });
    let map = lab();
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
    b["players"] = json!([{ "name": "P0", "team": 1 }, { "name": "P1", "team": 2 }]);
    let mut p = Pred::open(&map, &b);
    if space {
        assert!(p.room.eng.is_some(), "the 3D world made at open");
        p.jump3d(true);
    }
    p.ball(1, 1);
    p.ball(2, 2);
    (p, [1, 2])
}

fn vel(p: &Pred, id: u8) -> (f64, f64) {
    let h = p.room.players.iter().find(|q| q.id == id).unwrap().h;
    let b = p.room.sim.body(h);
    (b.vx, b.vy)
}
fn pos(p: &Pred, id: u8) -> (f64, f64) {
    let h = p.room.players.iter().find(|q| q.id == id).unwrap().h;
    let b = p.room.sim.body(h);
    (b.px, b.py)
}

/// client.ts rpClanks on Pred::contacts after a step: (wall knocks, ball knocks), with the page's touching set and its
/// 120 / 220 ms gates in ticks
struct Clanks {
    touching: HashSet<String>,
    at: HashMap<String, u32>,
    wall: usize,
    ball: usize,
}
impl Clanks {
    fn new() -> Clanks {
        Clanks { touching: HashSet::new(), at: HashMap::new(), wall: 0, ball: 0 }
    }
    fn read(&mut self, p: &Pred, pre: &HashMap<u8, (f64, f64)>, t: u32) {
        let f = p.contacts();
        let mut now = HashSet::new();
        let mut o = 0;
        while o + CONTACT <= f.len() {
            let (ka, kb) = (f[o], f[o + 2]);
            if ka == 1.0 || kb == 1.0 {
                let id = if ka == 1.0 { f[o + 3] } else { f[o + 1] } as u8;
                let key = format!("w:{id}");
                now.insert(key.clone());
                if !self.touching.contains(&key) {
                    let s = if ka == 0.0 { 1.0 } else { -1.0 };
                    let v = pre[&id];
                    let into = (v.0 * f[o + 4] + v.1 * f[o + 5]) * s;
                    if into >= 1.2 && t.wrapping_sub(*self.at.get(&key).unwrap_or(&0)) * 1000 / 60 >= 120 {
                        self.at.insert(key, t);
                        self.wall += 1;
                    }
                }
            } else if ka == 0.0 && kb == 0.0 {
                let (ia, ib) = (f[o + 1] as u8, f[o + 3] as u8);
                let key = format!("{}:{}", ia.min(ib), ia.max(ib));
                now.insert(key.clone());
                if !self.touching.contains(&key) {
                    let (pa, pb) = (pos(p, ia), pos(p, ib));
                    let (dx, dy) = (pb.0 - pa.0, pb.1 - pa.1);
                    let d = dx.hypot(dy).max(1e-9);
                    let (va, vb) = (pre[&ia], pre[&ib]);
                    let closing = ((va.0 - vb.0) * dx + (va.1 - vb.1) * dy) / d;
                    if closing >= 0.8 && t.wrapping_sub(*self.at.get(&key).unwrap_or(&0)) * 1000 / 60 >= 220 {
                        self.at.insert(key, t);
                        self.ball += 1;
                    }
                }
            }
            o += CONTACT;
        }
        self.touching = now;
    }
}

/// one scene a run: ball 1 (and ball 2 for ball hits) set, `n` ticks stepped with keys; the knocks heard
fn run(space: bool, kind: &str, i: usize) -> (usize, usize) {
    let (mut p, ids) = page(space);
    let far = (30.0, 18.0);
    let j = i as f64 * 0.01;
    // (the left wall's face is x 1; each scene starts the ball 3 tiles out)
    let (a, b, keys): ((f64, f64, f64, f64), (f64, f64, f64, f64), u32) = match kind {
        "head3" => ((2.4, 8.0 + j, -3.0, 0.0), (far.0, far.1, 0.0, 0.0), 0),
        "head6" => ((4.5, 8.0 + j, -6.0, 0.0), (far.0, far.1, 0.0, 0.0), 0),
        "head10" => ((4.5, 8.0 + j, -10.0, 0.0), (far.0, far.1, 0.0, 0.0), 0),
        "glance" => ((2.4, 8.0 + j, -2.5, 6.0), (far.0, far.1, 0.0, 0.0), 0),
        "ball" => ((10.0, 12.0 + j, 4.0, 0.0), (14.0, 12.0, -4.0, 0.0), 0),
        // (rolling along the top wall, its keys holding it on: one knock as it meets the wall, then none)
        _ => ((10.0, 2.0, 5.0, -1.5), (far.0, far.1, 0.0, 0.0), KEY_UP),
    };
    p.set(ids[0], true, a.0, a.1, 0.0, a.2, a.3, 0.0);
    p.set(ids[1], true, b.0, b.1, 0.0, b.2, b.3, 0.0);
    let mut c = Clanks::new();
    let ticks = if kind == "roll" { 120 } else { 60 };
    let t0 = 1000u32;
    for k in 0..ticks {
        let t = t0 + k;
        p.keys(ids[0], keys, 0);
        let pre: HashMap<u8, (f64, f64)> = ids.iter().map(|&id| (id, vel(&p, id))).collect();
        p.step(t, PHASE_PLAYING);
        c.read(&p, &pre, t);
    }
    (c.wall, c.ball)
}

fn counts(space: bool) -> Vec<(&'static str, usize)> {
    let kinds = ["head3", "head6", "head10", "glance", "ball", "roll"];
    let out = kinds
        .iter()
        .map(|&k| {
            let (mut w, mut b) = (0, 0);
            for i in 0..50 {
                let (x, y) = run(space, k, i);
                w += x;
                b += y;
            }
            (k, if k == "ball" { b } else { w })
        })
        .collect();
    crate::engine::set_all3d_mode(0);
    out
}

#[test]
fn knock3d_counts() {
    let normal = counts(false);
    let space = counts(true);
    for ((k, n), (_, s)) in normal.iter().zip(space.iter()) {
        println!("knock3d {k}: normal {n} 3d {s}");
    }
    for ((k, n), (_, s)) in normal.iter().zip(space.iter()) {
        if *k == "roll" {
            // (50 rolls: one knock each as the ball meets the wall, never one more)
            assert!(*n <= 50 && *s <= 50, "{k}: rolling along a wall knocks again (normal {n}, 3d {s})");
            assert!((*s as f64) >= *n as f64 * 0.9, "{k}: 3d {s} against normal {n}");
        } else {
            assert!(*n >= 45, "{k}: the normal room's scene knocks ({n})");
            assert!((*s as f64 - *n as f64).abs() <= *n as f64 * 0.1, "{k}: 3d {s} against normal {n}");
        }
    }
}
