use super::{base, Room, PHASE_PLAYING};
use serde_json::{json, Value};

const W: usize = 24;

/// a 24 by 16 flat box, a portal pair at (4, 7) and (14, 7), a spawn each side
fn portal_map() -> Value {
    let mut rows = vec!["#".repeat(W)];
    for y in 1..15 {
        let mut r: Vec<char> = format!("#{}#", ".".repeat(W - 2)).chars().collect();
        if y == 7 {
            r[4] = 'p';
            r[14] = 'p';
        }
        if y == 12 {
            r[2] = 'r';
            r[21] = 'b';
        }
        rows.push(r.into_iter().collect());
    }
    rows.push("#".repeat(W));
    json!({ "id": "reach-lab", "name": "Reach lab", "author": "test", "mode": "ctf", "tiles": rows, "portals": [[[4, 7], [14, 7]]] })
}
/// a private game on `m`, playing, one ball a side; `rules` the game's (physics 1: the TagBalls set), set as a host's
/// are (room.ts setRules: from_map keeps the base's Classic tuning and leaves the settings' rules unapplied)
pub(super) fn room_on(m: &Value, rules: Value) -> Room {
    let own = rules.as_object().cloned().unwrap_or_default();
    let mut b: Value = base::game(&json!({ "map": m, "isPrivate": true, "settings": { "bots": false, "rules": rules } }));
    b["players"] = json!([{ "name": "P0", "team": 1 }, { "name": "P1", "team": 2 }]);
    let mut room = Room::from_map(m, &b, &[1, 2]).expect("map engine");
    room.is_private = true;
    room.set_rules(own);
    room.start_countdown();
    room.phase_ends = room.tick + 1;
    for _ in 0..3000 {
        if room.phase == PHASE_PLAYING {
            break;
        }
        room.step();
    }
    room.step();
    assert_eq!(room.phase, PHASE_PLAYING);
    room
}
/// ball 0 still on the first portal, ball 1 still `d` tiles right of the exit: ball 1's speed away from the exit once
/// ball 0 has come out (`radius`, `impulse`: the shove the room plays, set on its phys as a room's base sets it)
fn shove_at(rules: Value, d: f64, shove: Option<(f64, f64)>) -> f64 {
    let mut room = room_on(&portal_map(), rules);
    if let Some((r, k)) = shove {
        room.phys.portal_shove_radius = r;
        room.phys.portal_shove_impulse = k;
    }
    let (h0, h1) = (room.players[0].h, room.players[1].h);
    room.players[0].pw.portal_ready = 0;
    room.players[0].portal_lock = -1;
    for _ in 0..6 {
        room.sim.set_transform(h1, 14.5 + d, 7.5, 0.0);
        room.sim.set_velocity(h1, 0.0, 0.0);
        room.sim.set_transform(h0, 4.5, 7.5, 0.0);
        room.sim.set_velocity(h0, 0.0, 0.0);
        room.players[0].keys = 0;
        room.players[1].keys = 0;
        room.step();
        let b0 = room.sim.body(h0);
        if (b0.px - 14.5).abs() < 0.6 && (b0.py - 7.5).abs() < 0.6 {
            return room.sim.body(h1).vx;
        }
    }
    panic!("ball 0 never came out of the portal");
}

/// the room's sets: Classic 4 tiles, 5.5 (base.rs PHYS_CLASSIC, constants.ts PHYS_CLASSIC), TagBalls none; the room says
/// ps only where it shoves and has a portal
#[test]
fn portal_shove_sets() {
    let c = room_on(&portal_map(), json!({}));
    assert_eq!((c.phys.portal_shove_radius, c.phys.portal_shove_impulse), (4.0, 5.5));
    assert_eq!(crate::session::room_info("r", &c, "local", None)["ps"], json!(1));
    let t = room_on(&portal_map(), json!({ "physics": 1 }));
    assert_eq!((t.phys.portal_shove_radius, t.phys.portal_shove_impulse), (0.0, 0.0));
    assert!(crate::session::room_info("r", &t, "local", None).get("ps").is_none());
    let mut m = portal_map();
    m["tiles"] = json!(m["tiles"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().replace('p', ".")).collect::<Vec<_>>());
    m["portals"] = json!([]);
    let n = room_on(&m, json!({}));
    assert!(crate::session::room_info("r", &n, "local", None).get("ps").is_none(), "no portal, no ps");
}

/// a ball 3 tiles from the exit: shoved about 5.5 x (1 - 3 / 4) = 1.375 tiles/s in Classic (a step's damping and
/// solve after the push take a little off); 0 in TagBalls; 0 with the shove a room before portal-shove-4 played (1.5
/// tiles, the control); 5 tiles out: 0
#[test]
fn portal_shove_reaches_4_tiles() {
    let now = shove_at(json!({}), 3.0, None);
    assert!(now > 1.0 && now < 1.45, "Classic, 3 tiles out: {now}");
    let tb = shove_at(json!({ "physics": 1 }), 3.0, None);
    assert!(tb.abs() < 1e-9, "TagBalls, 3 tiles out: {tb}");
    let before = shove_at(json!({}), 3.0, Some((1.5, 5.44)));
    assert!(before.abs() < 1e-9, "the shove before portal-shove-4, 3 tiles out: {before}");
    let far = shove_at(json!({}), 5.0, None);
    assert!(far.abs() < 1e-9, "Classic, 5 tiles out: {far}");
    // (near the exit both shove, the new one harder: 1 tile out 5.5 x 0.75 against 5.44 x 0.33)
    let (n1, b1) = (shove_at(json!({}), 1.0, None), shove_at(json!({}), 1.0, Some((1.5, 5.44))));
    assert!(n1 > b1 && b1 > 1.0, "1 tile out: now {n1}, before {b1}");
}

/// a 24 by 16 flat box with a Bomb item pad far from the balls (so the room plays items), a spawn each side
fn bomb_map() -> Value {
    let mut m = portal_map();
    m["tiles"] = json!(m["tiles"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().replace('p', ".")).collect::<Vec<_>>());
    m["portals"] = json!([]);
    m["objects"] = json!([{ "id": "i", "kind": "item", "x": 21.5, "y": 2.5, "params": { "it": "bomb" } }]);
    m
}
/// ball 0 at (6.5, 7.5) sets off a Rolling Bomb (`item` false) or a Bomb item (true), ball 1 still `d` tiles right of
/// it: ball 1's speed away from it at once (the push is a set velocity, room.rs explode_one); `radius`: the Rolling
/// Bomb's reach set on the room's phys (the control), else the room's own
fn bomb_at(rules: Value, d: f64, item: bool, radius: Option<f64>) -> f64 {
    let mut room = room_on(&bomb_map(), rules);
    if let Some(r) = radius {
        room.phys.blast_radius = r;
    }
    let (h0, h1) = (room.players[0].h, room.players[1].h);
    room.sim.set_transform(h0, 6.5, 7.5, 0.0);
    room.sim.set_velocity(h0, 0.0, 0.0);
    room.sim.set_transform(h1, 6.5 + d, 7.5, 0.0);
    room.sim.set_velocity(h1, 0.0, 0.0);
    if item {
        assert!(room.items_on(), "the map's pad: the room plays items");
        room.players[0].pw.item = super::items::ItemSt { k: 4, n: 1, m: 1, key: false, cd: 0 };
        room.players[0].keys = super::items::KEY_ITEM;
        room.items_step(0);
        assert_eq!(room.players[0].pw.item.n, 0, "the Bomb item went off");
    } else {
        room.players[0].pu[super::PU_BLAST] = room.tick + 600;
        room.blast(0);
    }
    room.sim.body(h1).vx
}

/// the reach in both sets: phys.blastRadius 5 (constants.ts ROLLING_BOMB_RADIUS), the centre push 14.1; the room says
/// br where the game gives the Rolling Bomb
#[test]
fn rolling_bomb_reach_sets() {
    for rules in [json!({}), json!({ "physics": 1 })] {
        let r = room_on(&bomb_map(), rules.clone());
        assert_eq!((r.phys.blast_radius, r.phys.blast_impulse), (5.0, 14.1), "{rules}");
        assert_eq!(crate::session::room_info("r", &r, "local", None)["br"], json!(1), "{rules}");
    }
    assert_eq!(super::items::ITEM_BOMB_RADIUS, 4.25);
    let off = room_on(&bomb_map(), json!({ "powerups": false }));
    if !off.pu_kinds.contains(&super::PU_BLAST) {
        assert!(crate::session::room_info("r", &off, "local", None).get("br").is_none(), "no Rolling Bomb, no br");
    }
}

/// a Rolling Bomb 4.6 tiles out: 14.1 x (1 - 4.6 / 5) = 1.128 (0 with the 4.25 reach, the control); 1 tile out 11.28
/// (10.78 before); the centre strength unchanged; 5.2 tiles out: 0. The Bomb item: 4.6 tiles out 0, 2 tiles out
/// 14.1 x (1 - 2 / 4.25), as before bomb-reach-5
#[test]
fn rolling_bomb_reaches_5_tiles() {
    let near = |a: f64, b: f64| (a - b).abs() < 1e-9;
    for rules in [json!({}), json!({ "physics": 1 })] {
        let now = bomb_at(rules.clone(), 4.6, false, None);
        assert!(near(now, 14.1 * (1.0 - 4.6 / 5.0)), "{rules}: Rolling Bomb, 4.6 tiles out: {now}");
        let before = bomb_at(rules.clone(), 4.6, false, Some(4.25));
        assert!(near(before, 0.0), "{rules}: the 4.25 reach, 4.6 tiles out: {before}");
        let one = bomb_at(rules.clone(), 1.0, false, None);
        assert!(near(one, 14.1 * 0.8), "{rules}: 1 tile out: {one}");
        let far = bomb_at(rules.clone(), 5.2, false, None);
        assert!(near(far, 0.0), "{rules}: 5.2 tiles out: {far}");
        let item_far = bomb_at(rules.clone(), 4.6, true, None);
        assert!(near(item_far, 0.0), "{rules}: the Bomb item, 4.6 tiles out: {item_far}");
        let item = bomb_at(rules.clone(), 2.0, true, None);
        assert!(near(item, 14.1 * (1.0 - 2.0 / 4.25)), "{rules}: the Bomb item, 2 tiles out: {item}");
    }
}
