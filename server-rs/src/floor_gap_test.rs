use crate::room::{base, Room, PHASE_PLAYING};
use serde_json::{json, Value};

fn room_on(map: &Value) -> Room {
    let teams: &[u8] = &[0, 1];
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": {} } }));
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
    room
}
/// a 24 by 12 map, floor at row 11, one piece of `kind` over the open floor (timer 1 s for the ones that fire)
fn map(kind: &str, body: Value, gravity: bool) -> Value {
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
    let mut m = json!({ "id": "gap-probe", "name": "Gap probe", "author": "test", "mode": "ctf", "tiles": rows,
        "contraptions": [{ "id": "c1", "kind": kind, "x": 12, "y": 5, "angle": 0, "body": body, "trig": "timer", "period": 1, "regrow": 1 }] });
    if gravity {
        m["gravity"] = 11.into();
    }
    m
}
fn why(e: &Box<dyn std::any::Any + Send>) -> String {
    e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default()
}
/// None: refused with "map engine"; Some(Ok): accepted and played 600 ticks; Some(Err): accepted and stopped (or the
/// map is refused another way, Some(Err) naming it)
fn verdict(m: &Value) -> Option<Result<(), String>> {
    match crate::room::custom::map_problem(m) {
        Some("map engine") => return None,
        Some(other) => return Some(Err(format!("refused: {other}"))),
        None => {}
    }
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let mut room = room_on(m);
        for _ in 0..600 {
            room.step();
        }
    }));
    Some(r.map_err(|e| why(&e)))
}
fn gear() -> Value {
    json!({ "k": "gear", "r": 1, "n": 8 })
}
fn cad() -> Value {
    json!({ "k": "cad", "node": { "path": [["M", -1, -0.6], ["L", 1.2, 0], ["L", -1, 0.6], ["Z"]] } })
}
fn bar() -> Value {
    json!({ "k": "bar", "w": 1.4, "h": 0.9 })
}

#[test]
fn floor_gap_dropper_gear_and_cad_refused_or_played() {
    for body in [gear(), cad()] {
        let m = map("dropper", body.clone(), true);
        let v = verdict(&m);
        #[cfg(floor_only)]
        assert_eq!(v, None, "a dropper with a {body} body is refused on the floor");
        #[cfg(not(floor_only))]
        assert_eq!(v, Some(Ok(())), "a dropper with a {body} body plays on the compare build");
    }
    assert_eq!(verdict(&map("dropper", bar(), true)), Some(Ok(())), "a bar anvil plays");
}

/// every kind the editor offers (shared/simData/contraptions.ts CT_KINDS), every body family: the rule is never wrong
/// in the dangerous direction (an accepted map that stops), and the room's verdict is the site mirror's
#[test]
fn floor_gap_every_kind_and_body() {
    let kinds = ["spinner", "pendulum", "turnstile", "seesaw", "flap", "slider", "crate", "tramp", "bridge", "glass", "dropper", "launcher", "catapult"];
    let mut bad = vec![];
    for kind in kinds {
        for (bn, body) in [("gear", gear()), ("cad", cad()), ("bar", bar())] {
            for grav in [true, false] {
                let m = map(kind, body.clone(), grav);
                let v = verdict(&m);
                if let Some(Err(e)) = &v {
                    if !e.starts_with("refused:") {
                        bad.push(format!("{kind} {bn} gravity {grav}: accepted and stopped: {e}"));
                    }
                }
                let refused = v.is_none();
                println!("FLOORGAP {kind} {bn} gravity {grav}: {}", if refused { "refused (map engine)".to_string() } else { format!("{v:?}") });
            }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

/// a capsule made on a dynamic body after its world stepped (a piece that spawns one during play) stops its room: the
/// dry run could not have seen it
#[cfg(floor_only)]
#[test]
fn floor_gap_a_moving_wall_made_during_play_stops() {
    use crate::tb2;
    let r = std::panic::catch_unwind(|| unsafe {
        tb2::tb_set_length_units(2.5);
        let w = tb2::tb_world_create(0.0, -10.0, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
        let before = crate::floor::stop_count();
        let b = tb2::tb_body_create(w, 2, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0);
        tb2::tb_def(1.0, 0.3, 0.2, 1, -1, 0, 0);
        assert!(tb2::tb_shape_capsule(b, -1.0, 0.0, 1.0, 0.0, 0.1) >= 0, "a capsule before the first step is made (and counted)");
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        let _ = before;
        tb2::tb_shape_capsule(b, -1.0, 1.0, 1.0, 1.0, 0.1);
    });
    let e = r.expect_err("a moving wall made during play stops");
    assert!(why(&e).contains("a capsule or segment made on a moving body during play"), "{}", why(&e));
    assert!(crate::floor::stop_count() > 0, "the stop is counted for /healthz floorStops");
}

/// the room's verdicts on every stored map (tbmaps/ and server-rs/maps/), kept in scripts/fixtures/floor-gap-verdicts.json
/// for the site's mirror test (scripts/floor-gap-test.ts: rustFloorGap must agree on each). Fails when the room's rule
/// changed and the file was not written again: `TB_FLOOR_GAP_WRITE=1 cargo test -p tb-room --lib floor_gap_fixture`
#[cfg(floor_only)]
#[test]
fn floor_gap_fixture_is_current() {
    let mut root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    while !root.join("tbmaps").is_dir() {
        assert!(root.pop(), "no tbmaps/ above {}", env!("CARGO_MANIFEST_DIR"));
    }
    let mut rows = std::collections::BTreeMap::new();
    for dir in ["tbmaps", "server-rs/maps"] {
        let mut files: Vec<_> = std::fs::read_dir(root.join(dir)).unwrap().filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.extension().map_or(false, |x| x == "json")).collect();
        files.sort();
        for f in files {
            let Ok(def) = serde_json::from_str::<Value>(&std::fs::read_to_string(&f).unwrap()) else { continue };
            if !def.is_object() || !def["tiles"].is_array() {
                continue;
            }
            let name = format!("{dir}/{}", f.file_name().unwrap().to_string_lossy());
            let gap = crate::room::custom::floor_gap(&def);
            let why = crate::room::custom::map_problem(&def);
            rows.insert(name, json!([gap, why]));
        }
    }
    // (the site's own maps: built-ins, imported, minis, Hangout, generated daily maps; scripts/floor-gap-site-maps.ts
    // writes them, 3 MB, not kept in git; with no file the site rows are left as they are and only checked by the site)
    let site = root.join("scripts/fixtures/floor-gap-site-maps.json");
    let have_site = site.is_file();
    if have_site {
        let all: serde_json::Map<String, Value> = serde_json::from_str(&std::fs::read_to_string(&site).unwrap()).unwrap();
        for (k, def) in all {
            rows.insert(format!("site/{k}"), json!([crate::room::custom::floor_gap(&def), crate::room::custom::map_problem(&def)]));
        }
    }
    let text = format!("{}\n", serde_json::to_string_pretty(&json!({
        "note": "the room's floor_gap and map_problem on every stored map (server-rs/src/floor_gap_test.rs floor_gap_fixture_is_current writes it; scripts/floor-gap-test.ts reads it)",
        "rule": rule_hash(&root),
        "maps": rows,
    })).unwrap());
    let path = root.join("scripts/fixtures/floor-gap-verdicts.json");
    let (n, refused) = (rows.len(), rows.values().filter(|v| v[0].is_string()).count());
    println!("FLOORGAPFIXTURE {n} maps, {refused} refused by floor_gap");
    for (k, v) in &rows {
        if v[0].is_string() {
            println!("FLOORGAPFIXTURE refused {k}: {}", v[0]);
        }
    }
    if std::env::var("TB_FLOOR_GAP_WRITE").is_ok() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, &text).unwrap();
        return;
    }
    let mut old = std::fs::read_to_string(&path).unwrap_or_default();
    if !have_site {
        // (keep the file's site rows: compare the stored-map rows and the rule only)
        let mut o: Value = serde_json::from_str(&old).unwrap_or(json!({}));
        if let Some(m) = o["maps"].as_object_mut() {
            m.retain(|k, _| !k.starts_with("site/"));
        }
        old = format!("{}\n", serde_json::to_string_pretty(&o).unwrap());
    }
    assert!(old == text, "{} is not the room's verdicts now: write it again with TB_FLOOR_GAP_WRITE=1 cargo test -p tb-room --lib floor_gap_fixture", path.display());
}

/// FNV-1a 64 of the room's floor-gap rule as written (custom.rs from `pub fn floor_gap(` to `pub const FLOOR_GAP_COPY`,
/// then floor/mod.rs `fn make_shape(` to its closing brace, room.rs `fn room_gate(` to its closing brace, then each
/// piece builder whole, RULE_PIECES in order; round 4: a builder that makes a new wall on a moving body moves the hash):
/// the fixture carries it, and scripts/floor-gap-test.ts computes the same, so a rule edited without the fixture written
/// again fails on the site side too
#[cfg(floor_only)]
const RULE_PIECES: [&str; 11] = ["buildpieces.rs", "ctdrop.rs", "ctfree.rs", "ctglass.rs", "cthinge.rs", "ctlayers.rs", "ctmotor.rs", "ctread.rs", "ctshot.rs", "gpieces.rs", "wallpieces.rs"];
#[cfg(floor_only)]
fn rule_hash(root: &std::path::Path) -> String {
    let c = std::fs::read_to_string(root.join("server-rs/src/custom.rs")).unwrap();
    let f = std::fs::read_to_string(root.join("server-rs/src/floor/mod.rs")).unwrap();
    let a = &c[c.find("pub fn floor_gap(").unwrap()..c.find("pub const FLOOR_GAP_COPY").unwrap()];
    let fs = f.find("fn make_shape(").unwrap();
    let b = &f[fs..fs + f[fs..].find("\n}\n").unwrap() + 3];
    let r = std::fs::read_to_string(root.join("server-rs/src/room.rs")).unwrap();
    let rs = r.find("fn room_gate(").unwrap();
    let g = &r[rs..rs + r[rs..].find("\n}\n").unwrap() + 3];
    let pieces: String = RULE_PIECES.iter().map(|p| std::fs::read_to_string(root.join("server-rs/src").join(p)).unwrap()).collect();
    let mut h: u64 = 0xcbf29ce484222325;
    for x in a.bytes().chain(b.bytes()).chain(g.bytes()).chain(pieces.bytes()) {
        h = (h ^ x as u64).wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

#[test]
fn floor_gap_maps_play() {
    let Ok(list) = std::env::var("TB_GAP_PLAY") else { return };
    let mut root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    while !root.join("tbmaps").is_dir() {
        assert!(root.pop());
    }
    for name in list.split(',').filter(|s| !s.is_empty()) {
        let def: Value = serde_json::from_str(&std::fs::read_to_string(root.join(name)).unwrap()).unwrap();
        let gap = crate::room::custom::floor_gap(&def);
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let mut room = room_on(&def);
            let mut s: u32 = 12345;
            let mut keys = [0u32; 2];
            for t in 0..3000u32 {
                if t % 30 == 0 {
                    for k in keys.iter_mut() {
                        s = s.wrapping_mul(1103515245).wrapping_add(12345);
                        *k = (s >> 16) & 15;
                    }
                }
                for (i, k) in keys.iter().enumerate() {
                    if i < room.players.len() {
                        room.players[i].keys = *k;
                    }
                }
                room.step();
            }
        }));
        let stop = match &r {
            Ok(()) => "none".to_string(),
            Err(e) => why(e).chars().take(160).collect(),
        };
        #[cfg(feature = "tee")]
        let tee = crate::tb2::tee_report().replace('\n', " | ").chars().take(600).collect::<String>();
        #[cfg(not(feature = "tee"))]
        let tee = "-".to_string();
        println!("GAPPLAY {name} verdict={gap:?} stop={stop} tee={tee}");
    }
}

/// shape kinds on this thread's dynamic bodies, by kind name, while `room` holds its world
#[cfg(floor_only)]
fn moving_shape_kinds() -> std::collections::BTreeMap<&'static str, u32> {
    crate::floor::with(|fl| {
        let mut k = std::collections::BTreeMap::new();
        for s in fl.shapes.a.iter().flatten() {
            if fl.bodies.get(s.body).map_or(false, |b| b.ty == crate::floor::BodyType::Dynamic) {
                *k.entry(match s.geom {
                    crate::floor::Geom::Circle { .. } => "circle",
                    crate::floor::Geom::Capsule { .. } => "capsule",
                    crate::floor::Geom::Segment { .. } => "segment",
                    _ => "polygon",
                })
                .or_insert(0) += 1;
            }
        }
        k
    })
}

#[cfg(floor_only)]
#[test]
fn floor_gap_agrees_with_the_shapes_the_world_carries() {
    let mut rows = vec!["#".repeat(24)];
    for y in 1..11 {
        rows.push(if y == 10 { format!("#.rR{}Bb.#", ".".repeat(16)) } else { format!("#{}#", ".".repeat(22)) });
    }
    rows.push("#".repeat(24));
    let base = json!({ "id": "t", "name": "T", "mode": "ctf", "tiles": rows });
    let cad = json!({ "k": "cad", "node": { "path": [["M", -1, -0.6], ["L", 1.2, 0], ["L", -1, 0.6], ["Z"]] } });
    let gear = json!({ "k": "gear", "r": 1, "n": 8 });
    for kind in ["crate", "seesaw", "slider", "dropper", "spinner"] {
        for body in [&gear, &cad] {
            let mut d = base.clone();
            d["contraptions"] = json!([{ "kind": kind, "x": 12, "y": 5, "angle": 0, "body": body }]);
            let gap = crate::room::custom::floor_gap(&d).is_some();
            // (round 4: the constructor refuses what the floor cannot carry, so a refused map has no world to count)
            let room = std::panic::catch_unwind(|| room_on(&d));
            let made = room.is_ok();
            let k = if made { moving_shape_kinds() } else { Default::default() };
            drop(room);
            println!("SHAPES {kind} {}: {k:?} refused={gap} built={made}", body["k"]);
            assert_eq!(gap, !made || k.contains_key("capsule") || k.contains_key("segment"), "{kind} {body}: {k:?}");
        }
    }
}

/// every "not in the floor" exit is the one stop (Floor::unimplemented: counted in floorStops, then a panic naming the
/// call, which the room's own catch, panics.rs in_room, turns into one ended room). One case a site kind: a call during
/// play (tb_body_set_type), a shape made at build (a sensor), a step (the solver's width), a restore (foreign bytes);
/// the capsule made during play is the test above. Each panics with the floor-only message and counts one stop.
#[cfg(floor_only)]
#[test]
fn floor_gap_every_not_in_the_floor_site_is_the_one_stop() {
    use crate::tb2;
    let world = || unsafe {
        tb2::tb_set_length_units(2.5);
        let w = tb2::tb_world_create(0.0, -10.0, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
        let b = tb2::tb_body_create(w, 2, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0);
        (w, b)
    };
    let cases: [(&str, Box<dyn Fn()>); 4] = [
        ("tb_body_set_type", Box::new(move || unsafe { tb2::tb_body_set_type(world().1, 1) })),
        ("sensor shape", Box::new(move || unsafe {
            let (_, b) = world();
            tb2::tb_def(1.0, 0.3, 0.2, 1, -1, 0, 1);
            tb2::tb_shape_circle(b, 0.0, 0.0, 0.5);
        })),
        ("contact solver width not 4 or 8", Box::new(move || unsafe {
            let (w, _) = world();
            crate::floor::set_lanes_as_if(3);
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
        })),
        ("tb_world_restore of bytes not the floor's", Box::new(move || unsafe {
            let (w, _) = world();
            let junk = [1u8, 2, 3, 4, 5, 6, 7, 8];
            tb2::tb_world_restore(w, junk.as_ptr(), junk.len() as i32);
        })),
    ];
    for (name, f) in cases.iter() {
        let before = crate::floor::stop_count();
        let e = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f())).expect_err(name);
        crate::floor::set_lanes_as_if(0);
        let m = why(&e);
        assert!(m.starts_with("floor-only: `") && m.contains(name) && m.contains("is not in the floor"), "{name}: {m}");
        assert!(crate::floor::stop_count() > before, "{name}: counted for floorStops");
    }
}
