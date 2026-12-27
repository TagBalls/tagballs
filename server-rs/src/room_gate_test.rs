use crate::room::{base, Room, MAP_ENGINE, PHASE_PLAYING};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Instant;

/// server-rs/ (this crate is built from server-rs/src by crates/room too)
fn server_rs() -> PathBuf {
    let mut d = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    while !d.join("src/room.rs").exists() {
        assert!(d.pop(), "server-rs/src/room.rs not found above {}", env!("CARGO_MANIFEST_DIR"));
    }
    d
}
fn rs_files(dir: &Path, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).unwrap().flatten() {
        let p = e.path();
        if p.is_dir() {
            if !p.ends_with("target") {
                rs_files(&p, out);
            }
        } else if p.extension().map_or(false, |x| x == "rs") {
            out.push(p);
        }
    }
}
/// `src` with comments taken out (line comments; enough for this crate, which writes no block comments in code)
fn code(src: &str) -> String {
    src.lines().map(|l| l.find("//").map_or(l, |i| &l[..i])).collect::<Vec<_>>().join("\n")
}

/// Every way to a crate::room::Room is checked: the struct is made by name only in the three unchecked builders, which
/// are private (or, build_layered, called only from one of them), and each of those is called only inside room_gate's
/// closures (or by another of them) in the three public constructors, which return Result. Allowed: a new caller of Room::from_map, build or
/// from_setup (it gets a Result). Forbidden: a new `pub fn` that writes `Room {` itself, or a call of build_unchecked
/// from anywhere but room.rs's build and from_map_unchecked (each fails here). The one tests-only builder,
/// from_map_unchecked_for_tests, must stay under cfg(test) (below).
#[test]
fn room_constructors_all_pass_the_gate() {
    let root = server_rs();
    let room = code(&std::fs::read_to_string(root.join("src/room.rs")).unwrap());
    for sig in [
        "pub fn from_map(map: &Value, base: &Value, teams: &[u8]) -> Result<Room, &'static str> {\n        room_gate(Some(map), || Room::from_map_unchecked(map, base, teams))\n    }",
        "pub(crate) fn build(map: &Value, base: &Value) -> Result<Room, &'static str> {\n        room_gate(Some(map), || Room::build_unchecked(map, base))\n    }",
        "pub fn from_setup(w: i32, js: &Value, remap: Option<&crate::setup::Remap>) -> Result<Room, &'static str> {\n        room_gate(None, || Room::from_setup_unchecked(w, js, remap))\n    }",
        "\n    fn from_map_unchecked(",
        "\n    fn build_unchecked(",
        "\n    fn from_setup_unchecked(",
    ] {
        assert!(room.contains(sig), "room.rs no longer has: {sig}");
    }
    let mut files = vec![];
    for d in ["src", "rl-env", "crates", "../room-wasm/src", "../brain-wasm"] {
        if root.join(d).exists() {
            rs_files(&root.join(d), &mut files);
        }
    }
    assert!(files.len() > 300, "only {} files read", files.len());
    let lit = regex_lite_room_literal();
    let mut calls: Vec<(String, &str)> = vec![];
    let mut literals: Vec<String> = vec![];
    for f in &files {
        let name = f.strip_prefix(&root).unwrap_or(f).display().to_string();
        if name == "src/room_gate_test.rs" {
            continue; // (this scan's own names)
        }
        let c = code(&std::fs::read_to_string(f).unwrap());
        for k in ["build_unchecked(", "from_map_unchecked(", "from_setup_unchecked(", "build_layered("] {
            for _ in c.matches(k).filter(|_| true) {
                calls.push((name.clone(), k));
            }
        }
        // (brain_rs has a Room of its own, its world's: not this one)
        if !name.contains("brain_rs/") {
            for (i, _) in c.match_indices("Room {") {
                if lit(&c[i..]) {
                    literals.push(name.clone());
                }
            }
        }
    }
    let n = |f: &str, k: &str| calls.iter().filter(|(a, b)| a == f && *b == k).count();
    let other: Vec<_> = calls.iter().filter(|(a, k)| !(a == "src/room.rs" || (a == "src/layers.rs" && (*k == "build_layered(" || *k == "from_setup_unchecked(")))).collect();
    assert!(other.is_empty(), "an unchecked builder named outside room.rs: {other:?}");
    // (definitions count once each: build_unchecked defined + called by build + from_map_unchecked; the others defined + 1)
    assert_eq!(n("src/room.rs", "build_unchecked("), 3, "build_unchecked: defined, and called by build and from_map_unchecked only");
    assert_eq!(n("src/room.rs", "from_map_unchecked("), 3, "from_map_unchecked: defined, and called by from_map and the tests-only builder only");
    // The tests-only builder: defined once in room.rs straight under #[cfg(test)], and named elsewhere only after a
    // file's #[cfg(test)] (its tests module). Allowed: a Builder test calling it inside `mod tests`. Forbidden: dropping
    // the attribute from its definition, or a call above a file's #[cfg(test)] (each fails here; outside cfg(test) the
    // call would not build either).
    let t = "from_map_unchecked_for_tests(";
    let def = "    #[cfg(test)]\n    pub(crate) fn from_map_unchecked_for_tests(";
    assert_eq!(room.matches("fn from_map_unchecked_for_tests(").count(), 1, "the tests-only builder: defined once");
    assert!(room.contains(def), "the tests-only builder is not straight under #[cfg(test)]");
    for f in &files {
        let name = f.strip_prefix(&root).unwrap_or(f).display().to_string();
        if name == "src/room_gate_test.rs" {
            continue;
        }
        let c = code(&std::fs::read_to_string(f).unwrap());
        let gate = c.find("#[cfg(test)]");
        for (i, _) in c.match_indices(t) {
            assert!(gate.map_or(false, |g| g < i), "{name}: {t} named outside cfg(test)");
        }
    }
    assert_eq!(n("src/room.rs", "from_setup_unchecked("), 3, "from_setup_unchecked: defined, and called by from_setup and build_unchecked only");
    assert_eq!(n("src/layers.rs", "from_setup_unchecked("), 1, "from_setup_unchecked: called by build_layered only");
    assert_eq!(n("src/room.rs", "build_layered("), 1, "build_layered: called by build_unchecked only");
    assert_eq!(n("src/layers.rs", "build_layered("), 1, "build_layered: defined once");
    literals.sort();
    assert_eq!(literals, vec!["src/room.rs".to_string()], "a Room made by name outside the unchecked builders");
}
/// whether `s` (from "Room {") is the struct made by name: its first field is the world, `sim`
fn regex_lite_room_literal() -> impl Fn(&str) -> bool {
    |s: &str| {
        let rest = s["Room {".len()..].trim_start();
        rest.starts_with("sim,") || rest.starts_with("sim:")
    }
}

fn room_on(map: &Value) -> Result<Room, &'static str> {
    let teams: &[u8] = &[0, 1];
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": {} } }));
    b["players"] = Value::Array(teams.iter().enumerate().map(|(k, t)| json!({ "name": format!("P{k}"), "team": t })).collect());
    let mut room = Room::from_map(map, &b, teams)?;
    room.is_private = true;
    room.start_countdown();
    room.phase_ends = room.tick + 1;
    for _ in 0..3000 {
        if room.phase == PHASE_PLAYING {
            break;
        }
        room.step();
    }
    Ok(room)
}
/// 24 by 12, an anvil dropper over the open floor, timer 1 s (round 1's and round 3's probe map)
fn dropper(body: Value, gravity: bool) -> Value {
    let mut rows = vec!["#".repeat(24)];
    for y in 1..11 {
        let mut r: Vec<char> = format!("#{}#", ".".repeat(22)).chars().collect();
        if y == 10 {
            r[2] = 'r';
            r[21] = 'b';
            r[3] = 'R';
            r[20] = 'B';
        }
        rows.push(r.into_iter().collect());
    }
    rows.push("#".repeat(24));
    let mut m = json!({ "id": "probe-dropper", "name": "Probe dropper", "author": "review", "mode": "ctf", "tiles": rows,
        "contraptions": [{ "id": "d1", "kind": "dropper", "x": 12, "y": 4, "body": body, "trig": "timer", "period": 1, "regrow": 1 }] });
    if gravity {
        m["gravity"] = 11.into();
    }
    m
}

/// round 3's probe B, kept: a map the room refuses is refused by the constructor itself (no caller can open it), and
/// what it does open plays 1,800 ticks with no floor stop. On the compare build (box2d) both open and play.
#[test]
fn r4_refused_map_never_steps() {
    let gear = json!({ "k": "gear", "r": 1, "n": 8 });
    for grav in [true, false] {
        let m = dropper(gear.clone(), grav);
        let p = crate::room::custom::map_problem(&m);
        let stops = crate::floor::stop_count();
        match room_on(&m) {
            Err(why) => {
                assert!(cfg!(floor_only), "the compare build refused gravity {grav}");
                assert_eq!(why, MAP_ENGINE);
                assert_eq!(p, Some("map engine"), "the constructor and map_problem disagree (gravity {grav})");
                // (and the page's base says so: rsRoom.ts rsRoomForGame refuses on it)
                let b = base::game(&json!({ "map": m, "isPrivate": true, "settings": { "bots": false, "rules": {} } }));
                assert_eq!(b["refused"], MAP_ENGINE);
            }
            Ok(mut room) => {
                assert_eq!(p, None, "map_problem refused a map the constructor opened (gravity {grav})");
                for _ in 0..1800 {
                    room.step();
                }
                assert_eq!(crate::floor::stop_count(), stops, "a floor stop while playing (gravity {grav})");
            }
        }
    }
    // (the Builder mini-game: refused by the constructor on the floor)
    let b = json!({ "id": "probe-builder", "mode": "mini", "mini": "builder", "gravity": 11, "tiles": ["#######", "#br...#", "#######"] });
    assert_eq!(room_on(&b).is_err(), cfg!(floor_only));
}

/// what room creation costs (map_problem, then the room), on a small, a typical and the largest map kept in
/// server-rs/maps (by tile cells), each asked twice (the second: map_problem's verdict from its cache). Prints
/// R4COST lines; asserts only that every one opens.
#[test]
fn r4_room_creation_cost() {
    let mut maps: Vec<(usize, String, Value)> = vec![];
    let mut files = vec![];
    rs_files_json(&server_rs().join("maps"), &mut files);
    for f in files {
        let Ok(js) = serde_json::from_str::<Value>(&std::fs::read_to_string(&f).unwrap_or_default()) else { continue };
        let m = if js["map"]["tiles"].is_array() { js["map"].clone() } else if js["tiles"].is_array() { js.clone() } else { continue };
        let cells = m["tiles"].as_array().unwrap().iter().map(|r| r.as_str().map_or(0, |s| s.chars().count())).sum();
        maps.push((cells, f.file_name().unwrap().to_string_lossy().to_string(), m));
    }
    maps.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
    assert!(maps.len() >= 3);
    let pick = [0, maps.len() / 2, maps.len() - 1];
    // (20 creations each: map_problem, the base, the room; the first is cold (no cached verdict), the median over all 20)
    for &k in &pick {
        let (cells, name, m) = &maps[k];
        let mut all = vec![];
        for _ in 0..20 {
            let t = Instant::now();
            let p = crate::room::custom::map_problem(m);
            let b = base::game(&json!({ "map": m, "isPrivate": true, "settings": { "bots": false, "rules": {} } }));
            let room = Room::from_map(m, &b, &[]);
            all.push(t.elapsed().as_secs_f64() * 1000.0);
            assert!(p.is_none() && room.is_ok(), "{name}: {p:?}");
        }
        let first = all[0];
        all.sort_by(|a, b| a.partial_cmp(b).unwrap());
        println!("R4COST {name} cells {cells}: first {first:.3} ms, median of 20 {:.3} ms (engine {})", (all[9] + all[10]) / 2.0, crate::tb2::ENGINE);
    }
}
fn rs_files_json(dir: &Path, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if p.extension().map_or(false, |x| x == "json") {
            out.push(p);
        }
    }
}
