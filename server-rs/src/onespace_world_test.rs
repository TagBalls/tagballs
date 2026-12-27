use super::ball_stand_test::place;
use super::j3_page_test::{air_row, floor_row, page_fix_aj};
use super::predict::Pred;
use super::{base, Room, PHASE_PLAYING};
use serde_json::{json, Value};

fn flat_ctf() -> Value {
    serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap()
}
fn world(r: &Room) -> u64 {
    r.eng.as_ref().expect("the 3D world made before the first tick").space.hash()
}
/// the server's room as net.rs makes it (from_map, then from_setup with World's config), n players
fn server(map: &Value, n: usize, exp: Option<&str>) -> (Room, Value, Vec<usize>) {
    let teams: Vec<u8> = (0..n).map(|i| 1 + (i % 2) as u8).collect();
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
    b["players"] = Value::Array(teams.iter().enumerate().map(|(i, t)| json!({ "name": format!("P{i}"), "team": t })).collect());
    let mut r = Room::from_map(map, &b, &teams).expect("map engine");
    r.is_private = true;
    let cfg = match exp { Some(e) => json!({ "map": map, "exp": e }), None => json!({ "map": map }) };
    crate::expgate::from_setup(&mut r, &cfg);
    let ks: Vec<usize> = (0..n).map(|i| r.players.iter().position(|p| p.name == format!("P{i}")).unwrap()).collect();
    (r, b, ks)
}
/// (server hash, page hash) at open, before tick 0 with every ball told, after tick 1
fn scene(n: usize, pile: bool) -> [(u64, u64); 3] {
    // (the server process: no TRIAL switch, the room's own mark decides)
    crate::engine::set_all3d_mode(0);
    let map = flat_ctf();
    let (mut r, b, ks) = server(&map, n, Some("rapier3d"));
    let open_s = world(&r);
    // (the page: its module's switch, lock, before pred_open)
    crate::engine::set_all3d_mode(2);
    let mut p = Pred::open(&map, &b);
    let open_p = world(&p.room);
    r.phase = PHASE_PLAYING;
    for (j, &k) in ks.iter().enumerate() {
        if pile {
            let (x, y) = (1.5 + (j % 4) as f64 * 0.96, 6.6 + (j / 4) as f64 * 0.96);
            place(&mut r, k, x, y, 0.0, 0.0);
            let h = r.players[k].h;
            r.eng.as_mut().unwrap().put(h, x as f32, y as f32, 0.0, 0.0, 0.0, None, None);
            let bd = &mut r.sim.bodies[h as usize];
            (bd.px, bd.py, bd.vx, bd.vy) = (x, y, 0.0, 0.0);
        }
    }
    // (the page hears of each ball and takes the server's word on it, as a snapshot tells it)
    for &k in &ks {
        let (id, team, h) = (r.players[k].id, r.players[k].team, r.players[k].h);
        p.ball(id, team);
        let bd = r.sim.body(h);
        let mut a = air_row(&r, k);
        if !r.flying(k) {
            a = floor_row(a.4, a.5);
        }
        page_fix_aj(&mut p, id, bd.active, [bd.px, bd.py, bd.angle, bd.vx, bd.vy, bd.w], a, r.j3_aj_told(k));
    }
    let t0 = (world(&r), world(&p.room));
    p.step(r.tick + 1, r.phase);
    for q in r.players.iter_mut() {
        q.keys = 0;
    }
    r.step();
    let t1 = (world(&r), world(&p.room));
    if t1.0 != t1.1 {
        // (which bodies differ, in arena order: the slots are made in one order on both sides)
        let (es, ep) = (r.eng.as_ref().unwrap(), p.room.eng.as_ref().unwrap());
        println!("onespace_world steps srv tick {} air {} page tick {} air {}", es.tick, es.air.len(), ep.tick, ep.air.len());
        for ((hs, bs), (_, bp)) in es.space.w.bodies.iter().zip(ep.space.w.bodies.iter()) {
            let (a, b) = ((bs.position(), bs.linvel(), bs.angvel(), bs.is_enabled(), bs.is_sleeping(), bs.locked_axes(), bs.activation().time_since_can_sleep), (bp.position(), bp.linvel(), bp.angvel(), bp.is_enabled(), bp.is_sleeping(), bp.locked_axes(), bp.activation().time_since_can_sleep));
            if format!("{a:?}") != format!("{b:?}") {
                println!("onespace_world body {:?} srv {a:?} page {b:?}", hs.into_raw_parts());
            }
        }
    }
    crate::engine::set_all3d_mode(0);
    [(open_s, open_p), t0, t1]
}

#[test]
fn onespace_world_before_first_tick() {
    // (control: a room without the mark makes no world; the Jump 3D rule's rooms make theirs on the first tick)
    crate::engine::set_all3d_mode(0);
    let (r, _, _) = server(&flat_ctf(), 2, None);
    assert!(r.eng.is_none(), "an unmarked room makes no 3D world");
    let mut bad = vec![];
    let mut empty = [(0, 0); 3];
    for (name, n, pile) in [("empty", 0, false), ("spawns16", 16, false), ("pile16", 16, true)] {
        let hs = scene(n, pile);
        if n == 0 {
            empty = hs;
        }
        // (the balls are in the world from their placing (Room::j3_place, Pred::set): a 16-ball world never hashes as
        // the empty one, at open (the server's balls joined before its world was made), tick 0 or tick 1)
        for (when, ((s, p), (es, ep))) in ["open", "tick0", "tick1"].iter().zip(hs.iter().zip(empty.iter())) {
            if n > 0 && (s == es || (*when != "open" && p == ep)) {
                bad.push(format!("{name} {when}: a 16-ball world hashes as the empty one"));
            }
        }
        for (when, (s, p)) in ["open", "tick0", "tick1"].iter().zip(hs) {
            println!("onespace_world {name} {when} srv {s:016x} page {p:016x} {}", if s == p { "same" } else { "DIFF" });
            // (at open the page has heard of no ball yet; the server's balls joined before its world was made)
            if s != p && !(n > 0 && *when == "open") {
                bad.push(format!("{name} {when}"));
            }
        }
    }
    assert!(bad.is_empty(), "page and server worlds differ: {bad:?}");
}

#[test]
fn onespace_touch_begins_once() {
    crate::engine::set_all3d_mode(0);
    let (mut r, _, ks) = server(&flat_ctf(), 2, Some("rapier3d"));
    assert!(r.sim.ground.is_none(), "flat-ctf has no ground: the case this test covers");
    r.phase = PHASE_PLAYING;
    r.step();
    let put = |r: &mut Room, k: usize, x: f64, y: f64| {
        place(r, k, x, y, 0.0, 0.0);
        let h = r.players[k].h;
        r.eng.as_mut().unwrap().put(h, x as f32, y as f32, 0.0, 0.0, 0.0, None, None);
        let bd = &mut r.sim.bodies[h as usize];
        (bd.px, bd.py, bd.vx, bd.vy) = (x, y, 0.0, 0.0);
    };
    let (a, b) = (r.players[ks[0]].id, r.players[ks[1]].id);
    let pair = (a.min(b), a.max(b));
    let touches = |r: &mut Room| {
        r.contacts.clear();
        r.air_after_step();
        std::mem::take(&mut r.contacts)
    };
    put(&mut r, ks[0], 2.0, 6.6);
    put(&mut r, ks[1], 2.96, 6.6);
    assert_eq!(touches(&mut r), vec![pair], "two balls touching: one touch as it begins");
    assert!(touches(&mut r).is_empty(), "still touching: not counted again");
    put(&mut r, ks[1], 12.0, 6.6);
    assert!(touches(&mut r).is_empty(), "apart: no touch");
    put(&mut r, ks[1], 2.96, 6.6);
    assert_eq!(touches(&mut r), vec![pair], "touching again: a new touch");
    crate::engine::set_all3d_mode(0);
}

#[test]
fn onespace_rewind_across_a_touch() {
    crate::engine::set_all3d_mode(0);
    let (mut r, _, ks) = server(&flat_ctf(), 2, Some("rapier3d"));
    r.phase = PHASE_PLAYING;
    r.step();
    let (a, b) = (r.players[ks[0]].id, r.players[ks[1]].id);
    let pair = (a.min(b), a.max(b));
    // (b stops 0.9 tile from a, overlapping, from tick 16 on: one touch begins and lasts; passing through a would end
    // it and begin a second)
    let at = |t: usize| (2.0, (2.5 - 0.1 * t as f64).max(0.9));
    let tick = |r: &mut Room, t: usize| {
        for (k, (x, y)) in [(ks[0], (2.0, 6.6)), (ks[1], { let (x, d) = at(t); (x + d, 6.6) })] {
            place(r, k, x, y, 0.0, 0.0);
            let h = r.players[k].h;
            r.eng.as_mut().unwrap().put(h, x as f32, y as f32, 0.0, 0.0, 0.0, None, None);
            let bd = &mut r.sim.bodies[h as usize];
            (bd.px, bd.py, bd.vx, bd.vy) = (x, y, 0.0, 0.0);
        }
        r.contacts.clear();
        r.air_after_step();
        std::mem::take(&mut r.contacts)
    };
    let mut saves = vec![];
    let mut first = vec![];
    for t in 0..=37 {
        first.push(tick(&mut r, t));
        saves.push(r.eng.as_ref().unwrap().save());
    }
    let begun: Vec<usize> = first.iter().enumerate().filter(|(_, c)| c.contains(&pair)).map(|(t, _)| t).collect();
    assert_eq!(begun.len(), 1, "one touch as it begins in the first run: {begun:?}");
    assert!(begun[0] > 8 && begun[0] < 30, "the touch inside the rewound ticks: {}", begun[0]);
    let hash1 = world(&r);
    // (the correction: back 22 ticks, to the tick just before the touch (apart there; a load that kept the newest
    // met3d would replay its first tick with the pair already met), and the same places again)
    let k = begun[0] - 1;
    assert_eq!(37 - k, 22, "a 22-tick rewind");
    r.eng.as_mut().unwrap().load(&saves[k]);
    let mut again = vec![];
    for t in k + 1..=37 {
        again.push(tick(&mut r, t));
    }
    assert_eq!(again, first[k + 1..].to_vec(), "the touches replayed equal the first run's (a touch counted once, not lost, not twice)");
    assert_eq!(world(&r), hash1, "the world after the replay equals the first run's");
    // (and a rewind to a tick after the touch began: still touching, not counted again)
    r.eng.as_mut().unwrap().load(&saves[begun[0] + 1]);
    assert!(tick(&mut r, begun[0] + 2).is_empty(), "a rewind to a tick after the touch: no second touch");
    crate::engine::set_all3d_mode(0);
}

fn walls_scene(srv_rule: bool, page_rule: bool) -> (usize, bool) {
    walls_scene_t(srv_rule, page_rule, false)
}
/// `flip`: the server's room toggles classicWalls (rules.rs set_classic) to the other side before play, as a rules
/// change mid-game does, while the page opens fresh with the rule's new value (the page reopens on a rules change)
fn walls_scene_t(srv_rule: bool, page_rule: bool, flip: bool) -> (usize, bool) {
    crate::engine::set_all3d_mode(0);
    let map = flat_ctf();
    let rules = |on: bool| if on { json!({ "classicWalls": 1 }) } else { json!({}) };
    let teams: Vec<u8> = (0..8).map(|i| 1 + (i % 2) as u8).collect();
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": rules(srv_rule) } }));
    b["players"] = Value::Array(teams.iter().enumerate().map(|(i, t)| json!({ "name": format!("P{i}"), "team": t })).collect());
    let mut r = Room::from_map(&map, &b, &teams).expect("map engine");
    r.is_private = true;
    crate::expgate::from_setup(&mut r, &json!({ "map": map, "exp": "rapier3d" }));
    let ks: Vec<usize> = (0..8).map(|i| r.players.iter().position(|p| p.name == format!("P{i}")).unwrap()).collect();
    if flip {
        r.eng.as_mut().unwrap().set_classic(!srv_rule);
    }
    let classic = r.eng.as_ref().unwrap().space.classic;
    let mut pb = b.clone();
    pb["settings"]["rules"] = rules(page_rule);
    crate::engine::set_all3d_mode(2);
    let mut p = Pred::open(&map, &pb);
    r.phase = PHASE_PLAYING;
    for (j, &k) in ks.iter().enumerate() {
        let (x, y, vx) = (3.0, 6.6 + j as f64 * 1.2, -(1.0 + j as f64 * 0.7));
        place(&mut r, k, x, y, vx, 0.0);
        let h = r.players[k].h;
        r.eng.as_mut().unwrap().put(h, x as f32, y as f32, vx as f32, 0.0, 0.0, None, None);
        let bd = &mut r.sim.bodies[h as usize];
        (bd.px, bd.py, bd.vx, bd.vy) = (x, y, vx, 0.0);
    }
    for &k in &ks {
        let (id, team, h) = (r.players[k].id, r.players[k].team, r.players[k].h);
        p.ball(id, team);
        let bd = r.sim.body(h);
        let mut a = air_row(&r, k);
        if !r.flying(k) {
            a = floor_row(a.4, a.5);
        }
        page_fix_aj(&mut p, id, bd.active, [bd.px, bd.py, bd.angle, bd.vx, bd.vy, bd.w], a, r.j3_aj_told(k));
    }
    let mut same = 0;
    for _ in 0..90 {
        p.step(r.tick + 1, r.phase);
        for q in r.players.iter_mut() {
            q.keys = 0;
        }
        r.step();
        if world(&r) == world(&p.room) {
            same += 1;
        }
    }
    crate::engine::set_all3d_mode(0);
    (same, classic)
}

#[test]
fn onespace_classic_walls_page_equal() {
    let on = walls_scene(true, true);
    let off = walls_scene(false, false);
    let miss = walls_scene(true, false);
    println!("onespace_classic_walls same ticks of 90: on {} (srv classic {}), off {} (srv classic {}), page missed the rule {}", on.0, on.1, off.0, off.1, miss.0);
    assert!(on.1 && !off.1, "the room's rule makes the server's world classic");
    assert_eq!((on.0, off.0), (90, 90), "page and server worlds differ");
    assert!(miss.0 < 90, "control: a page without the rule should part from the server");
    // (rroom-spin3: the server's rule toggled, the page fresh with the new value: equal both ways)
    let on_off = walls_scene_t(true, false, true);
    let off_on = walls_scene_t(false, true, true);
    println!("onespace_classic_walls toggled: on to off {} (srv classic {}), off to on {} (srv classic {})", on_off.0, on_off.1, off_on.0, off_on.1);
    assert!(!on_off.1 && off_on.1, "the toggle reached the server's world");
    assert_eq!((on_off.0, off_on.0), (90, 90), "page and server worlds differ after a classicWalls toggle");
}
