//! Harness B for W2's kernels (map.rs, shots.rs, juke.rs, lineup.rs): `tb-rooms brain-map <dump>...` reads what
//! server-rs/tools/brain-map-dump.ts wrote (a map as the brain's view has it, the TypeScript's answers to
//! prepareBots' work and to random asks, in order), works each out again here and compares bit for bit (f32 and f64
//! bits: a -0 for a 0 or another NaN is a difference). Prints one line per map and the totals; exits 1 on any difference.
use std::rc::Rc;

use serde_json::Value;

use super::juke::{juke_keys, JukeMem, JukeStep};
use super::lineup::lineup_keys;
use super::map::{field_at, map_ok, near_gap, route_down, route_down_into, BotData, ExtraBase, Launch, Shut, C_JUKE, C_LINEUP, C_SEARCH};
use super::shots::PadShots;
use super::consts::{Phys, PHYS_CLASSIC};
use super::juke::Foe;
use super::view::{FeatType, ParsedMap};

fn b64(s: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => continue,
        } as u32;
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    out
}
/// a base64 Float32Array (for route_check.rs)
pub fn f32s_pub(b: &str) -> Vec<f32> {
    f32s(&Value::String(b.to_string()))
}
fn f32s(v: &Value) -> Vec<f32> {
    b64(v.as_str().unwrap_or("")).chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
}
fn i32s(v: &Value) -> Vec<i32> {
    b64(v.as_str().unwrap_or("")).chunks_exact(4).map(|c| i32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
}
fn i16s(v: &Value) -> Vec<i16> {
    b64(v.as_str().unwrap_or("")).chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]])).collect()
}
fn u8s(v: &Value) -> Vec<u8> {
    b64(v.as_str().unwrap_or(""))
}
/// a dump's number (num(): "Inf", "-Inf", "NaN", "-0" for those)
fn num(v: &Value) -> f64 {
    match v {
        Value::String(s) => match s.as_str() {
            "Inf" => f64::INFINITY,
            "-Inf" => f64::NEG_INFINITY,
            "-0" => -0.0,
            _ => f64::NAN,
        },
        _ => v.as_f64().unwrap_or(f64::NAN),
    }
}
fn same(a: f64, b: f64) -> bool {
    a.to_bits() == b.to_bits() || (a.is_nan() && b.is_nan())
}
fn same32(a: &[f32], b: &[f32]) -> Option<usize> {
    if a.len() != b.len() {
        return Some(usize::MAX);
    }
    (0..a.len()).find(|&i| a[i].to_bits() != b[i].to_bits())
}
fn fnv(h: u32, w: u32) -> u32 {
    (h ^ w).wrapping_mul(0x01000193)
}
fn hash_f32(mut h: u32, a: &[f32]) -> u32 {
    h = fnv(h, a.len() as u32);
    for v in a {
        h = fnv(h, v.to_bits());
    }
    h
}

/// W1's parse (view.rs) of a dumped map, and where it differs from the TypeScript's own parse written with it (the
/// fields W2's kernels read; None: the same)
pub fn map_from(src: &Value) -> (ParsedMap, Option<String>) {
    let m = ParsedMap::parse(&src["def"]);
    let grid: Vec<Vec<char>> = src["grid"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().chars().collect()).collect();
    let by_cell: Vec<Vec<usize>> = src["byCell"].as_array().unwrap().iter().map(|c| c.as_array().map(|a| a.iter().map(|v| v.as_u64().unwrap() as usize).collect()).unwrap_or_default()).collect();
    let flags: Vec<usize> = src["flags"].as_array().unwrap().iter().map(|v| v.as_u64().unwrap() as usize).collect();
    let loops: Vec<Vec<(f64, f64)>> = src["loops"].as_array().unwrap().iter().map(|l| l.as_array().unwrap().iter().map(|p| (p[0].as_f64().unwrap(), p[1].as_f64().unwrap())).collect()).collect();
    let mat: Vec<u8> = src["mat"].as_array().unwrap().iter().map(|v| v.as_u64().unwrap() as u8).collect();
    let feats = src["features"].as_array().unwrap();
    let mut bad: Vec<String> = vec![];
    if m.w as i64 != src["w"].as_i64().unwrap() || m.h as i64 != src["h"].as_i64().unwrap() || m.grid != grid {
        bad.push("grid".into());
    }
    if feats.len() != m.features.len() {
        bad.push(format!("{} features, TS {}", m.features.len(), feats.len()));
    } else {
        for (f, t) in m.features.iter().zip(feats) {
            let ok = Some(f.i as u64) == t["i"].as_u64()
                && kind_of(t["type"].as_str().unwrap()) == Some(f.kind)
                && Some(f.x as i64) == t["x"].as_i64()
                && Some(f.y as i64) == t["y"].as_i64()
                && same(f.cx, t["cx"].as_f64().unwrap())
                && same(f.cy, t["cy"].as_f64().unwrap())
                && Some(f.team as u64) == t["team"].as_u64()
                && f.hole == t["hole"].as_bool().unwrap_or(false)
                && f.hole_r == t["holeR"].as_f64()
                && f.layer.map(|l| l as u64) == t["layer"].as_u64()
                && f.to == t["to"].as_array().map(|a| (a[0].as_i64().unwrap() as i32, a[1].as_i64().unwrap() as i32));
            if !ok {
                bad.push(format!("feature {}", f.i));
                break;
            }
        }
    }
    if m.by_cell != by_cell {
        bad.push("byCell".into());
    }
    if m.flags != flags {
        bad.push("flags".into());
    }
    if m.mat != mat {
        bad.push("mat".into());
    }
    if m.loops != loops {
        bad.push("loops".into());
    }
    (m, if bad.is_empty() { None } else { Some(bad.join(", ")) })
}
fn kind_of(s: &str) -> Option<FeatType> {
    use FeatType::*;
    Some(match s {
        "spike" => Spike,
        "boost" => Boost,
        "flag" => Flag,
        "spawn" => Spawn,
        "bomb" => Bomb,
        "powerup" => Powerup,
        "button" => Button,
        "gate" => Gate,
        "speed" => Speed,
        "endzone" => Endzone,
        "portal" => Portal,
        "rally" => Rally,
        "egg" => Egg,
        "bumper" => Bumper,
        "door" => Door,
        "checkpoint" => Checkpoint,
        "exit" => Exit,
        "bwall" => Bwall,
        "whitehole" => Whitehole,
        "swappad" => Swappad,
        "laser" => Laser,
        "trap" => Trap,
        "crumble" => Crumble,
        "track" => Track,
        "spikesw" => Spikesw,
        // (a wired yellow block's own feature: the brain reads it as it does the on/off one, view.rs)
        "sblock" => Spikesw,
        _ => return None,
    })
}
/// a Phys object written as JSON (the rules' physics), over Classic's
fn phys_of(v: &Value) -> Phys {
    let mut p = PHYS_CLASSIC;
    if let Some(o) = v.as_object() {
        for (k, x) in o {
            if let Some(x) = x.as_f64() {
                p.set(k, x);
            }
        }
    }
    p
}

#[derive(Default)]
struct Tally {
    checks: u64,
    fails: u64,
    by: std::collections::BTreeMap<&'static str, (u64, u64)>,
    first: Vec<String>,
}
impl Tally {
    fn check(&mut self, what: &'static str, ok: bool, info: impl FnOnce() -> String) {
        self.checks += 1;
        let e = self.by.entry(what).or_default();
        e.0 += 1;
        if !ok {
            self.fails += 1;
            e.1 += 1;
            if self.first.len() < 12 {
                self.first.push(format!("{what}: {}", info()));
            }
        }
    }
}

fn shots_same(t: &mut Tally, name: &str, want: &Value, got: &Option<Rc<Vec<PadShots>>>) {
    match (want.as_array(), got) {
        (None, None) => t.check("shots", true, String::new),
        (Some(wl), Some(gl)) => {
            t.check("shots", wl.len() == gl.len(), || format!("{name}: {} pads, Rust {}", wl.len(), gl.len()));
            for (w, s) in wl.iter().zip(gl.iter()) {
                let mut hx = 0x811c9dc5u32;
                for a in 0..s.n.len() {
                    hx = hash_f32(hx, &s.x[a]);
                    hx = hash_f32(hx, &s.y[a]);
                }
                let via_ok = w["via"].as_array().map(|v| v.len() == s.via.len() && v.iter().zip(s.via.iter()).all(|(a, b)| a.as_array().map(|x| x.iter().map(|q| q.as_i64().unwrap()).collect::<Vec<_>>()) == Some(b.clone()))).unwrap_or(false);
                let ft_ok = w["flagT"].as_array().map(|v| v.len() == s.flag_t.len() && v.iter().zip(s.flag_t.iter()).all(|(a, b)| i16s(a) == *b)).unwrap_or(false);
                let ok = w["pad"].as_u64() == Some(s.pad as u64) && same32(&f32s(&w["back"]), &s.back).is_none() && i16s(&w["n"]) == s.n && w["xy"].as_u64() == Some(hx as u64) && same32(&f32s(&w["box"]), &s.bx).is_none() && via_ok && ft_ok;
                t.check("shots", ok, || {
                    let tn = i16s(&w["n"]);
                    let a = (0..tn.len().min(s.n.len())).find(|&a| tn[a] != s.n[a]);
                    let b = same32(&f32s(&w["back"]), &s.back);
                    format!("{name} pad {}: n first diff at {a:?} (TS {:?} Rust {:?}), back {b:?}, xy {}, box {:?}, via {via_ok}, flagT {ft_ok}", s.pad, a.map(|a| tn[a]), a.map(|a| s.n[a]), w["xy"].as_u64() == Some(hx as u64), same32(&f32s(&w["box"]), &s.bx))
                });
            }
        }
        _ => t.check("shots", false, || format!("{name}: one side has none")),
    }
}

/// a multi-layer map's dump (G1): the ground's parse (map_from), each view above it, every feature's links and the
/// spawns, then the stacked grid (costs, lips, one-ways, ramps, spikes, the stairs' links, the back links, the cuts)
fn check_layered(d: &Value, name: &str, m: ParsedMap, parse_bad: Option<String>, t: &mut Tally) -> bool {
    let (c0, f0) = (t.checks, t.fails);
    let src = &d["src"];
    t.check("layers: ground parse", parse_bad.is_none(), || format!("{name}: {}", parse_bad.clone().unwrap_or_default()));
    let views = src["views"].as_array().cloned().unwrap_or_default();
    t.check("layers: count", views.len() == m.layers.len(), || format!("{name}: {} views, TS {}", m.layers.len(), views.len()));
    for (l, (v, tv)) in m.layers.iter().zip(views.iter()).enumerate() {
        let grid: Vec<Vec<char>> = tv["grid"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().chars().collect()).collect();
        let by_cell: Vec<Vec<usize>> = tv["byCell"].as_array().unwrap().iter().map(|c| c.as_array().map(|a| a.iter().map(|v| v.as_u64().unwrap() as usize).collect()).unwrap_or_default()).collect();
        let mat: Vec<u8> = tv["mat"].as_array().unwrap().iter().map(|v| v.as_u64().unwrap() as u8).collect();
        let loops: Vec<Vec<(f64, f64)>> = tv["loops"].as_array().unwrap().iter().map(|lp| lp.as_array().unwrap().iter().map(|p| (p[0].as_f64().unwrap(), p[1].as_f64().unwrap())).collect()).collect();
        t.check("layers: view grid", v.grid == grid, || {
            let at = (0..grid.len().max(v.grid.len())).find_map(|y| {
                let (a, b) = (grid.get(y).cloned().unwrap_or_default(), v.grid.get(y).cloned().unwrap_or_default());
                (0..a.len().max(b.len())).find(|&x| a.get(x) != b.get(x)).map(|x| (x, y, a.get(x).copied(), b.get(x).copied()))
            });
            format!("{name} layer {} first cell {at:?} (x, y, TS, Rust), rows TS {} Rust {}", l + 1, grid.len(), v.grid.len())
        });
        t.check("layers: view byCell", v.by_cell == by_cell, || format!("{name} layer {}", l + 1));
        t.check("layers: view mat", v.mat == mat, || format!("{name} layer {}", l + 1));
        t.check("layers: view loops", v.loops == loops, || format!("{name} layer {}", l + 1));
    }
    let tl = src["links"].as_array().cloned().unwrap_or_default();
    for (f, w) in m.features.iter().zip(tl.iter()) {
        let targets = w[2].as_array().map(|a| a.iter().map(|v| v.as_u64().unwrap() as usize).collect::<Vec<_>>());
        let exits: Vec<(i32, i32, f64, Option<usize>, Option<u8>)> = w[5].as_array().unwrap().iter().map(|e| (e[0].as_i64().unwrap() as i32, e[1].as_i64().unwrap() as i32, e[2].as_f64().unwrap(), e[3].as_u64().map(|v| v as usize), e[4].as_u64().map(|v| v as u8))).collect();
        let got: Vec<(i32, i32, f64, Option<usize>, Option<u8>)> = f.exits.iter().map(|e| (e.to.0, e.to.1, e.w, e.pair, e.to_layer)).collect();
        let ok = w[0].as_u64().map(|v| v as usize) == f.pair && w[1].as_u64().map(|v| v as u8) == f.to_layer && targets.unwrap_or_default() == f.targets.clone().unwrap_or_default() && w[3].as_bool() == Some(f.exit) && w[4].as_bool() == Some(f.two_way) && exits == got;
        t.check("layers: feature links", ok, || format!("{name} feature {}: TS {w} Rust pair {:?} toLayer {:?} targets {:?} exit {} twoWay {} exits {got:?}", f.i, f.pair, f.to_layer, f.targets, f.exit, f.two_way));
    }
    let sp: Vec<(u8, Vec<usize>)> = src["spawns"].as_array().unwrap().iter().map(|e| (e[0].as_u64().unwrap() as u8, e[1].as_array().unwrap().iter().map(|v| v.as_u64().unwrap() as usize).collect())).collect();
    t.check("layers: spawns", sp == m.spawns, || format!("{name}: TS {sp:?} Rust {:?}", m.spawns));
    t.check("layers: planes", d["out"]["planes"].as_u64() == Some(m.planes as u64), || name.to_string());
    let mut data = BotData::new(&m);
    let g = data.grid(&m);
    let og = &d["out"]["grid"];
    t.check("layers: grid size", og["w"].as_u64() == Some(g.w as u64) && og["h"].as_u64() == Some(g.h as u64) && og["S"].as_u64() == Some(g.s as u64), || format!("{name}: TS {}x{} S {} Rust {}x{} S {}", og["w"], og["h"], og["S"], g.w, g.h, g.s));
    t.check("layers: grid.cost", same32(&f32s(&og["cost"]), &g.cost).is_none(), || format!("{name} cell {:?}", same32(&f32s(&og["cost"]), &g.cost)));
    t.check("layers: grid.lip", u8s(&og["lip"]) == g.lip, || name.to_string());
    t.check("layers: grid.oneway", u8s(&og["oneway"]) == g.oneway, || name.to_string());
    t.check("layers: grid.rampIn", og["rampIn"].as_str().map(|_| u8s(&og["rampIn"])) == g.ramp_in, || name.to_string());
    t.check("layers: grid.spikes", og["spikes"].as_array().map(|a| a.iter().map(|v| v.as_u64().unwrap() as usize).collect::<Vec<_>>()) == Some(g.spikes.clone()), || name.to_string());
    let sorted = |mm: &Option<std::collections::HashMap<i64, Vec<i64>>>| -> Option<Vec<(i64, Vec<i64>)>> {
        mm.as_ref().map(|mm| {
            let mut v: Vec<(i64, Vec<i64>)> = mm.iter().map(|(k, l)| (*k, l.clone())).collect();
            v.sort_by_key(|e| e.0);
            v
        })
    };
    let tmap = |v: &Value| -> Option<Vec<(i64, Vec<i64>)>> { v.as_array().map(|a| a.iter().map(|e| (e[0].as_i64().unwrap(), e[1].as_array().unwrap().iter().map(|x| x.as_i64().unwrap()).collect())).collect()) };
    t.check("layers: grid.links", tmap(&og["links"]) == sorted(&g.links), || format!("{name}: TS {} Rust {:?}", og["links"], sorted(&g.links)));
    t.check("layers: grid.back", tmap(&og["back"]) == sorted(&g.back), || format!("{name}: TS {} Rust {:?}", og["back"], sorted(&g.back)));
    let tcut: Option<Vec<i64>> = og["cut"].as_array().map(|a| a.iter().map(|v| v.as_i64().unwrap()).collect());
    let rcut: Option<Vec<i64>> = g.cut.as_ref().map(|c| {
        let mut v: Vec<i64> = c.iter().copied().collect();
        v.sort();
        v
    });
    t.check("layers: grid.cut", tcut == rcut, || format!("{name}: TS {:?} Rust {:?}", tcut.as_ref().map(|c| c.len()), rcut.as_ref().map(|c| c.len())));
    for e in d["out"]["clear"].as_array().cloned().unwrap_or_default() {
        let (l, x, y) = (e[0].as_i64().unwrap(), e[1].as_f64().unwrap(), e[2].as_f64().unwrap());
        let want = match &e[3] {
            Value::String(s) if s == "Inf" => f64::INFINITY,
            v => v.as_f64().unwrap_or(f64::NAN),
        };
        let got = data.clearance_l(&m, l).map_or(f64::NAN, |c| c.at(x, y));
        t.check("layers: clearance", got.to_bits() == want.to_bits(), || format!("{name} layer {l} at {x},{y}: TS {want} Rust {got}"));
    }
    let gg = data.gap_grid(&m);
    let want_gap = d["out"]["gap"].as_str().map(|_| f32s(&d["out"]["gap"]));
    let got_gap = if Rc::ptr_eq(&gg, &g) { None } else { Some(gg.cost.clone()) };
    t.check("layers: gap grid", match (&want_gap, &got_gap) { (None, None) => true, (Some(a), Some(b)) => same32(a, b).is_none(), _ => false }, || format!("{name}: TS {} Rust {}", want_gap.is_some(), got_gap.is_some()));
    // (the room cost on the stacked grid, and the fields to each team's end zone tiles on their layers)
    let want_roomy = d["out"]["roomy"].as_str().map(|_| f32s(&d["out"]["roomy"]));
    let got_roomy = data.clear_cost(&m).map(|f| f.to_vec());
    t.check("layers: roomy", match (&want_roomy, &got_roomy) { (None, None) => true, (Some(a), Some(b)) => same32(a, b).is_none(), _ => false }, || format!("{name}: TS {} Rust {} {:?}", want_roomy.is_some(), got_roomy.is_some(), match (&want_roomy, &got_roomy) { (Some(a), Some(b)) => same32(a, b), _ => None }));
    for (i, team) in [1u8, 2].into_iter().enumerate() {
        let wz = d["out"]["zones"][i].as_str().map(|_| f32s(&d["out"]["zones"][i]));
        let gz = data.field_to_zone(&m, team).map(|f| f.to_vec());
        t.check("layers: zone field", match (&wz, &gz) { (None, None) => true, (Some(a), Some(b)) => same32(a, b).is_none(), _ => false }, || format!("{name} team {team}: TS {} Rust {}", wz.is_some(), gz.is_some()));
    }
    // (the stairs in the searches: islands, fields to the flags, orbs, pads and bombs on their layers, route costs)
    let o = &d["out"];
    t.check("layers: islands", i32s(&o["islands"]) == *data.islands(&m), || name.to_string());
    for e in o["fields"].as_array().cloned().unwrap_or_default() {
        let k = e[0].as_i64().unwrap();
        let want = f32s(&e[1]);
        let (l, x, y) = (super::map::cell_layer(&g, k), super::map::cell_x(&g, k), super::map::cell_y(&g, k));
        let got = data.field_to(&m, x as f64 + 0.5, y as f64 + 0.5, Some(l as u8));
        let bad = got.as_ref().map_or(Some(usize::MAX), |f| same32(&want, f));
        t.check("layers: fields", bad.is_none(), || format!("{name} field {k}: first cell {bad:?}"));
    }
    let none = vec![0u8; g.cost.len()];
    for e in o["routeCosts"].as_array().cloned().unwrap_or_default() {
        let (a, b) = (e[0].as_i64().unwrap(), e[1].as_i64().unwrap());
        let want = match &e[2] {
            Value::String(s) if s == "Inf" => f64::INFINITY,
            v => v.as_f64().unwrap_or(f64::NAN),
        };
        let got = data.route_cost(&m, false, a, b, &none);
        t.check("layers: routeCost", got.to_bits() == want.to_bits(), || format!("{name} {a} to {b}: TS {want} Rust {got}"));
    }
    println!("{name}: {} checks, {} differences (layered: parse and stacked grid)", t.checks - c0, t.fails - f0);
    true
}

/// one dump: (checked, failed, skipped)
fn check_dump(path: &str, t: &mut Tally) -> bool {
    let text = match std::fs::read_to_string(path) {
        Ok(s) => s,
        Err(e) => {
            println!("{path}: {e}");
            return false;
        }
    };
    let d: Value = serde_json::from_str(&text).expect("dump json");
    let name = d["name"].as_str().unwrap_or(path).to_string();
    let (m, parse_bad) = map_from(&d["src"]);
    if d["layered"].as_bool() == Some(true) {
        return check_layered(&d, &name, m, parse_bad, t);
    }
    if !map_ok(&m) {
        println!("{name}: skipped (not a map the Rust brain plays)");
        return false;
    }
    let p = phys_of(&d["phys"]);
    let pc = phys_of(&d["classic"]);
    let o = &d["out"];
    let (c0, f0) = (t.checks, t.fails);
    t.check("view (W1's parse)", parse_bad.is_none(), || format!("{name}: {}", parse_bad.clone().unwrap_or_default()));
    let mut data = BotData::new(&m);
    data.prepare_map(&m);
    for (team, all) in [(1u8, false), (2, false), (1, true), (2, true)] {
        data.pad_shots_for(&m, &pc, team, all);
    }
    let g = data.grid(&m);
    let og = &o["grid"];
    let fails_at = |a: &[f32], b: &[f32]| same32(a, b).map(|i| if i == usize::MAX { format!("length {} vs {}", a.len(), b.len()) } else { format!("cell {i}: TS {} Rust {}", a[i], b[i]) }).unwrap_or_default();
    t.check("grid.cost", same32(&f32s(&og["cost"]), &g.cost).is_none(), || format!("{name} {}", fails_at(&f32s(&og["cost"]), &g.cost)));
    t.check("grid.lip", u8s(&og["lip"]) == g.lip, || name.clone());
    t.check("grid.oneway", u8s(&og["oneway"]) == g.oneway, || name.clone());
    t.check("grid.rampIn", og["rampIn"].as_str().map(|_| u8s(&og["rampIn"])) == g.ramp_in, || name.clone());
    t.check("grid.flow", og["flow"].as_str().map(|_| f32s(&og["flow"])).map(|a| a.iter().map(|v| v.to_bits()).collect::<Vec<_>>()) == g.flow.as_ref().map(|a| a.iter().map(|v| v.to_bits()).collect::<Vec<_>>()), || name.clone());
    t.check("grid.spikes", og["spikes"].as_array().map(|a| a.iter().map(|v| v.as_u64().unwrap() as usize).collect::<Vec<_>>()) == Some(g.spikes.clone()), || name.clone());
    t.check("islands", i32s(&o["islands"]) == *data.islands(&m), || name.clone());
    let clr = data.clearance(&m);
    match (&o["clear"], &clr) {
        (Value::Null, None) => t.check("clearance", true, String::new),
        (oc, Some(c)) if !oc.is_null() => {
            let want = f32s(&oc["grid"]);
            let got = c.samples();
            t.check("clearance", same32(&want, &got).is_none(), || format!("{name} sample {}", fails_at(&want, &got)));
        }
        _ => t.check("clearance", false, || format!("{name}: one side has none")),
    }
    let cc = data.clear_cost(&m);
    t.check("clearCost", match (&o["clearCost"], &cc) {
        (Value::Null, None) => true,
        (v, Some(c)) if !v.is_null() => same32(&f32s(v), c).is_none(),
        _ => false,
    }, || format!("{name} {}", cc.as_ref().map(|c| fails_at(&f32s(&o["clearCost"]), c)).unwrap_or_default()));
    let ls = data.launches(&m);
    let want_l = o["launches"].as_array().unwrap();
    let l_ok = want_l.len() == ls.len()
        && want_l.iter().zip(ls.iter()).all(|(w, (k, l))| w[0].as_u64() == Some(*k as u64) && w[1].as_array().unwrap().iter().map(|v| v.as_i64().unwrap() as i32).collect::<Vec<_>>() == l.land.to_vec() && same32(&f32s(&w[2]), &l.len).is_none());
    t.check("launches", l_ok, || format!("{name}: TS {} pads, Rust {}", want_l.len(), ls.len()));
    if let Some(want_b) = o["bombThrows"].as_array() {
        let bt = data.bomb_throws(&m);
        let b_ok = want_b.len() == bt.len()
            && want_b.iter().zip(bt.iter()).all(|(w, (k, l))| w[0].as_u64() == Some(*k as u64) && w[1].as_array().unwrap().iter().map(|v| v.as_i64().unwrap() as i32).collect::<Vec<_>>() == l.land.to_vec() && same32(&f32s(&w[2]), &l.len).is_none());
        t.check("bombThrows", b_ok, || format!("{name}: TS {} bombs, Rust {}", want_b.len(), bt.len()));
    }
    for fv in o["fields"].as_array().unwrap() {
        let k = fv[0].as_i64().unwrap();
        let want = f32s(&fv[1]);
        let got = data.field_made(k);
        t.check("fields", got.as_ref().map(|g| same32(&want, g).is_none()).unwrap_or(false), || format!("{name} field {k}: {}", got.as_ref().map(|g| fails_at(&want, g)).unwrap_or("missing".into())));
    }
    let gg = data.gap_grid(&m);
    t.check("gapGrid", match &o["gap"] {
        Value::Null => !gg.base,
        v => gg.base && same32(&f32s(v), &gg.cost).is_none(),
    }, || format!("{name} {}", if gg.base { fails_at(&f32s(&o["gap"]), &gg.cost) } else { "Rust has none".into() }));
    for fv in o["gapFields"].as_array().unwrap() {
        let k = fv[0].as_u64().unwrap() as usize;
        let want = f32s(&fv[1]);
        let got = data.gap_field_made(k);
        t.check("gapFields", got.as_ref().map(|g| same32(&want, g).is_none()).unwrap_or(false), || format!("{name} gap field {k}"));
    }
    let sg = data.spike_gaps(&m);
    let want_sg: Vec<[f64; 4]> = o["spikeGaps"]["list"].as_array().unwrap().iter().map(|g| [g[0].as_f64().unwrap(), g[1].as_f64().unwrap(), g[2].as_f64().unwrap(), g[3].as_f64().unwrap()]).collect();
    let got_sg: Vec<[f64; 4]> = sg.list.iter().map(|g| [g.x, g.y, g.l as f64, g.w]).collect();
    t.check("spikeGaps", want_sg.len() == got_sg.len() && want_sg.iter().zip(got_sg.iter()).all(|(a, b)| (0..4).all(|i| same(a[i], b[i]))), || format!("{name}: TS {} gaps, Rust {}", want_sg.len(), got_sg.len()));
    t.check("spikeGaps.spikes", o["spikeGaps"]["spikes"].as_array().unwrap().iter().map(|v| v.as_u64().unwrap() as usize).collect::<Vec<_>>() == sg.spikes, || name.clone());
    for sv in o["shots"].as_array().unwrap() {
        let pp = if sv["phys"].as_str() == Some("classic") { &pc } else { &p };
        let got = data.pad_shots_for(&m, pp, sv["team"].as_u64().unwrap() as u8, sv["all"].as_bool().unwrap());
        shots_same(t, &format!("{name} {} team {} all {}", sv["phys"], sv["team"], sv["all"]), &sv["list"], &got);
    }
    /* the asks, in the TypeScript's order */
    let n_cells = (m.w * m.h) as usize;
    let mut cost = [0f64; 8];
    for a in o["asks"].as_array().unwrap() {
        match a["k"].as_str().unwrap() {
            "fp" => {
                let bseed = a["bseed"].as_i64().unwrap() as i32;
                let pct = a["pct"].as_u64().unwrap() as u32;
                let mut bh = 0x811c9dc5u32;
                let mut bn = 0u64;
                let mut blocked = |k: usize| -> bool {
                    bh = fnv(bh, k as u32);
                    bn += 1;
                    (((k as i32 + 1).wrapping_mul(0x9e3779b1u32 as i32) ^ bseed) as u32) % 97 < pct
                };
                let cc = data.clear_cost(&m);
                let ek = a["extraKind"].as_u64().unwrap();
                let ex2: Vec<f32> = if ek == 2 { f32s(&a["extra"]) } else { Vec::new() };
                let (extra, xb): (Option<&[f32]>, Option<ExtraBase>) = match (ek, &cc) {
                    (1, Some(c)) => (Some(&c[..]), None),
                    (2, Some(c)) => (Some(&ex2[..]), Some(ExtraBase { base: &c[..], lo: a["lo"].as_i64().unwrap(), hi: a["hi"].as_i64().unwrap() })),
                    _ => (None, None),
                };
                let jumps: Option<Vec<(usize, usize)>> = a["jumps"].as_array().map(|j| j.iter().map(|p| (p[0].as_u64().unwrap() as usize, p[1].as_u64().unwrap() as usize)).collect());
                let lk = a["lk"].as_u64().unwrap();
                let lmap: Option<Vec<(usize, Launch)>> = if lk == 0 {
                    None
                } else {
                    let base = data.launches(&m);
                    let tcs = a["tcs"].as_array().unwrap();
                    Some(
                        base.iter()
                            .enumerate()
                            .map(|(i, (k, l))| {
                                let mut l = l.clone();
                                if lk == 2 {
                                    let mut tc = [0f32; 9];
                                    for (j, v) in tcs[i].as_array().unwrap().iter().enumerate() {
                                        tc[j] = v.as_f64().unwrap() as f32;
                                    }
                                    l.tc = Some(tc);
                                }
                                (*k, l)
                            })
                            .collect(),
                    )
                };
                let shut = a["shut"].as_array().map(|c| {
                    let cells: Vec<i64> = c.iter().map(|v| v.as_i64().unwrap()).collect();
                    Shut { key: cells.iter().map(|v| v.to_string()).collect::<Vec<_>>().join(","), cells }
                });
                let s = a["s"].as_i64().unwrap();
                let tt = a["t"].as_i64().unwrap();
                let w = m.w as i64;
                let p0 = data.search_pops;
                let c0 = data.cost[C_SEARCH];
                let path = data.find_path(&m, a["gap"].as_u64() == Some(1), s % w, s / w, tt % w, tt / w, &mut blocked, extra, jumps.as_deref(), lmap.as_deref(), shut.as_ref(), xb.as_ref(), a["trip"].as_bool().unwrap());
                let pops = data.search_pops - p0;
                let want: Option<Vec<usize>> = a["path"].as_array().map(|p| p.iter().map(|v| v.as_u64().unwrap() as usize).collect());
                let ok = want == path && pops == a["pops"].as_f64().unwrap() && data.cost[C_SEARCH] - c0 == a["cost"].as_f64().unwrap() && bh as u64 == a["bh"].as_u64().unwrap() && bn == a["bn"].as_u64().unwrap();
                t.check("findPath", ok, || format!("{name} {s}->{tt} gap {} extra {ek} lk {lk} jumps {} shut {} trip {}: TS {} cells {} popped, {} calls; Rust {} cells {pops} popped, {bn} calls", a["gap"], a["jumps"].is_array(), a["shut"].is_array(), a["trip"], want.as_ref().map(|p| p.len() as i64).unwrap_or(-1), a["pops"], a["bn"], path.as_ref().map(|p| p.len() as i64).unwrap_or(-1)));
            }
            "rc" => {
                let bseed = a["bseed"].as_i64().unwrap() as i32;
                let pct = a["pct"].as_u64().unwrap() as u32;
                let blocked: Vec<u8> = (0..n_cells).map(|k| if (((k as i32 + 1).wrapping_mul(0x9e3779b1u32 as i32) ^ bseed) as u32) % 97 < pct { 1 } else { 0 }).collect();
                let v = data.route_cost(&m, a["gap"].as_u64() == Some(1), a["from"].as_i64().unwrap(), a["to"].as_i64().unwrap(), &blocked);
                t.check("routeCost", same(v, num(&a["v"])), || format!("{name} {}->{}: TS {} Rust {v}", a["from"], a["to"], num(&a["v"])));
            }
            "fd" => {
                let (x, y) = (a["x"].as_f64().unwrap(), a["y"].as_f64().unwrap());
                let f = data.field_to(&m, x, y, None);
                t.check("fieldTo", f.is_some() == a["has"].as_bool().unwrap() && f.as_ref().map(|f| hash_f32(0x811c9dc5, f) as u64) .unwrap_or(0) == a["hash"].as_u64().unwrap(), || format!("{name} field to ({x}, {y})"));
                let (fx, fy, n) = (a["fx"].as_f64().unwrap(), a["fy"].as_f64().unwrap(), a["n"].as_i64().unwrap());
                if let Some(f) = &f {
                    let rd = route_down(&m, f, fx, fy, n);
                    t.check("routeDown", a["rd"].as_array().map(|v| v.iter().map(|q| q.as_u64().unwrap() as usize).collect::<Vec<_>>()) == Some(rd), || name.clone());
                    let mut into = vec![0i32; a["into"].as_u64().unwrap() as usize];
                    let rc = route_down_into(&m, f, fx, fy, n, &mut into);
                    t.check("routeDownInto", rc as u64 == a["rc"].as_u64().unwrap() && a["ri"].as_array().unwrap().iter().map(|v| v.as_i64().unwrap() as i32).collect::<Vec<_>>() == into[..rc].to_vec(), || name.clone());
                }
                let fa = field_at(&m, f.as_deref(), fx, fy, x, y, 0);
                t.check("fieldAt", same(fa, num(&a["fa"])), || format!("{name}: TS {} Rust {fa}", num(&a["fa"])));
            }
            "ng" => {
                let (x, y, r) = (a["x"].as_f64().unwrap(), a["y"].as_f64().unwrap(), a["r"].as_f64().unwrap());
                let sg = data.spike_gaps(&m);
                let gp = near_gap(&sg, 0, x, y, r).map(|g| vec![g.x, g.y, g.l as f64, g.w]);
                let want = a["gap"].as_array().map(|v| v.iter().map(|q| q.as_f64().unwrap()).collect::<Vec<_>>());
                t.check("nearGap", want == gp, || format!("{name} ({x}, {y}) r {r}: TS {want:?} Rust {gp:?}"));
                let ff = a["ff"].as_i64().unwrap();
                let (f, tx, ty) = if ff >= 0 {
                    let fe = &m.features[ff as usize];
                    (data.field_to(&m, fe.cx, fe.cy, None), fe.cx, fe.cy)
                } else {
                    (None, 0.0, 0.0)
                };
                let fa = field_at(&m, f.as_deref(), x, y, tx, ty, 0);
                t.check("fieldAt", same(fa, num(&a["fa"])), || format!("{name}: TS {} Rust {fa}", num(&a["fa"])));
            }
            "ca" => {
                let pts: Vec<f64> = a["pts"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
                let sc = data.spike_clearance(&m);
                let clr = data.clearance(&m);
                for i in 0..pts.len() / 2 {
                    let (x, y) = (pts[i * 2], pts[i * 2 + 1]);
                    if let Some(c) = &clr {
                        let v = c.at(x, y);
                        t.check("clear.at", same(v, num(&a["at"][i])), || format!("{name} ({x}, {y}): TS {} Rust {v}", num(&a["at"][i])));
                        t.check("clear.mat", c.mat(x, y) as i64 == a["mat"][i].as_i64().unwrap(), || name.clone());
                    }
                    if let Some(c) = &sc {
                        let v = super::map::clear_at(c, x, y);
                        t.check("spikeClear.at", same(v, num(&a["sat"][i])), || format!("{name} ({x}, {y}): TS {} Rust {v}", num(&a["sat"][i])));
                    }
                }
            }
            "jk" => {
                let Some(c) = data.clearance(&m) else { continue };
                let (acc, max, damp) = (a["acc"].as_f64().unwrap(), a["max"].as_f64().unwrap(), a["damp"].as_f64().unwrap());
                let use_mem = a["useMem"].as_bool().unwrap();
                let use_step = a["useStep"].as_bool().unwrap();
                let home = a["home"].as_i64().unwrap();
                let hf = if home >= 0 {
                    let f = &m.features[home as usize];
                    data.field_to(&m, f.cx, f.cy, None).map(|fl| (fl, f.cx, f.cy))
                } else {
                    None
                };
                let use_risk = a["risk"].as_bool().unwrap();
                let mut mem = JukeMem { i: 0, i2: 0, hold: 0, at: -1, kept: false };
                let mut step = JukeStep { cur: 0, g: -1, at: -1 };
                for r in a["runs"].as_array().unwrap() {
                    let g = |k: &str| r[k].as_f64().unwrap();
                    let foes: Vec<Foe> = r["foes"].as_array().unwrap().iter().map(|f| Foe { x: f[0].as_f64().unwrap(), y: f[1].as_f64().unwrap(), vx: f[2].as_f64().unwrap(), vy: f[3].as_f64().unwrap(), a: f[4].as_f64().unwrap(), m: f[5].as_f64().unwrap() }).collect();
                    let hz: Vec<f64> = r["hz"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
                    let portals: Vec<f64> = r["portals"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
                    let px = g("px");
                    let prog_f = hf.as_ref().map(|(fl, hx, hy)| {
                        let fl = fl.clone();
                        let (hx, hy) = (*hx, *hy);
                        let mm = &m;
                        move |x: f64, y: f64| field_at(mm, Some(&fl), x, y, hx, hy, 0)
                    });
                    let risk_f = move |x: f64, _y: f64| super::jsnum::max(0.0, x - px) * 0.3;
                    let c0 = cost[C_JUKE];
                    let j = juke_keys(&c, acc, max, damp, &p, px, g("py"), g("vx"), g("vy"), g("gx"), g("gy"), &foes, &hz, r["from"].as_i64().unwrap(), &portals, prog_f.as_ref().map(|f| f as &dyn Fn(f64, f64) -> f64), if use_mem { Some(&mut mem) } else { None }, r["tick"].as_i64().unwrap(), if use_step { Some(&mut step) } else { None }, if use_risk { Some(&risk_f as &dyn Fn(f64, f64) -> f64) } else { None }, &mut cost);
                    let want = &r["out"];
                    let out_ok = match (want.as_array(), &j) {
                        (None, None) => true,
                        (Some(w), Some(j)) => w[0].as_u64() == Some(j.keys as u64) && same(num(&w[1]), j.score) && w[2].as_bool() == Some(j.safe) && same(num(&w[3]), j.margin),
                        _ => false,
                    };
                    let wm = &r["mem"];
                    let mem_ok = !use_mem || (wm[0].as_i64() == Some(mem.i as i64) && wm[1].as_i64() == Some(mem.i2 as i64) && wm[2].as_i64() == Some(mem.hold as i64) && wm[3].as_i64() == Some(mem.at) && wm[4].as_bool() == Some(mem.kept));
                    let ws = &r["step"];
                    let step_ok = !use_step || (ws[0].as_i64() == Some(step.cur as i64) && ws[1].as_i64() == Some(step.g as i64) && ws[2].as_i64() == Some(step.at));
                    let cost_ok = cost[C_JUKE] - c0 == r["cost"].as_f64().unwrap();
                    t.check("juke", out_ok && mem_ok && step_ok && cost_ok, || format!("{name} tick {}: TS {} Rust {j:?}; mem {mem_ok} step {step_ok} cost {cost_ok}", r["tick"], want));
                }
            }
            "lu" => {
                let Some(c) = data.clearance(&m) else { continue };
                let g = |k: &str| a[k].as_f64().unwrap();
                let avoid: Vec<f64> = a["avoid"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
                let c0 = cost[C_LINEUP];
                let l = lineup_keys(&c, g("acc"), g("max"), g("damp"), g("px"), g("py"), g("vx"), g("vy"), g("cx"), g("cy"), g("ux"), g("uy"), g("touch"), &avoid, g("tol"), a["maxT"].as_i64().unwrap(), &mut cost);
                let want = &a["out"];
                let ok = match (want.as_array(), &l) {
                    (None, None) => true,
                    (Some(w), Some(l)) => w[0].as_u64() == Some(l.keys as u64) && w[1].as_i64() == Some(l.t) && same(num(&w[2]), l.err),
                    _ => false,
                } && cost[C_LINEUP] - c0 == a["cost"].as_f64().unwrap();
                // (acos: the platform's until jsnum::acos lands; an err differing only in its last bits is told apart)
                let near = match (want.as_array(), &l) {
                    (Some(w), Some(l)) => w[0].as_u64() == Some(l.keys as u64) && w[1].as_i64() == Some(l.t) && (num(&w[2]) - l.err).abs() < 1e-12,
                    _ => false,
                };
                t.check(if ok || !near { "lineup" } else { "lineup.acosbits" }, ok, || format!("{name}: TS {want} Rust {l:?}"));
            }
            _ => {}
        }
    }
    let (c1, f1) = (t.checks - c0, t.fails - f0);
    println!("{name}: {c1} checks, {f1} differences");
    true
}

/// `tb-rooms brain-map <dump>...`
pub fn run(paths: &[String]) {
    let mut t = Tally::default();
    let (mut maps, mut skipped) = (0, 0);
    for p in paths {
        if check_dump(p, &mut t) {
            maps += 1;
        } else {
            skipped += 1;
        }
    }
    println!("---- {maps} maps ({skipped} skipped), {} checks, {} differences", t.checks, t.fails);
    for (k, (n, f)) in &t.by {
        println!("  {k:<18} {n:>9} checked {f:>6} different");
    }
    for l in &t.first {
        println!("  first: {l}");
    }
    if t.fails > 0 {
        std::process::exit(1);
    }
}
