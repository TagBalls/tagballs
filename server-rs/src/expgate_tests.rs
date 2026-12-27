use super::*;
use crate::room::{Room, PHASE_ENDED, PHASE_WARMUP};
use serde_json::{json, Value};

const ID: &str = "t-exp";

/// this thread's table holds one gated row, the boostball mini-game
fn gate_on() {
    TEST_GATED.with(|t| *t.borrow_mut() = vec![(ID.to_string(), "boostball".to_string())]);
}

fn map(name: &str) -> Value {
    serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{name}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap()
}

fn room(cfg: &Value) -> Room {
    let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
    base["players"] = json!([]);
    base["isPrivate"] = json!(true);
    let mut r = Room::from_map(&map("flat-ctf"), &base, &[]).expect("flat-ctf is a floor map");
    from_setup(&mut r, cfg);
    r
}

#[test]
fn unmarked_experimental_ask_is_refused() {
    gate_on();
    assert_eq!(setup_problem(&json!({ "map": map("mini-boostball") })), Some(NOT_ALLOWED));
    // (a plain map without a mark: as before)
    assert_eq!(setup_problem(&json!({ "map": map("flat-ctf") })), None);
}

#[test]
fn marked_experimental_ask_is_accepted() {
    gate_on();
    let cfg = json!({ "map": map("mini-boostball"), "exp": ID });
    assert_eq!(setup_problem(&cfg), None);
    assert_eq!(room(&cfg).custom.exp.as_deref(), Some(ID));
}

#[test]
fn unknown_experiment_id_is_refused() {
    gate_on();
    for exp in [json!("nosuch"), json!(1), json!(true), json!({ "id": ID })] {
        assert_eq!(setup_problem(&json!({ "map": map("flat-ctf"), "exp": exp })), Some(UNKNOWN), "{exp}");
        assert_eq!(room(&json!({ "exp": exp })).custom.exp, None);
    }
    // (the table empty: every mark is unknown, so no experiment plays before its row lands)
    TEST_GATED.with(|t| t.borrow_mut().clear());
    assert_eq!(setup_problem(&json!({ "map": map("flat-ctf"), "exp": ID })), Some(UNKNOWN));
    // (the built-in table holds real rows (builder-run), never the test id)
    assert!(!GATED.iter().any(|g| g.id == ID));
}

/// invariant 13: an id that left GATED reads as no mark (a game made before is re-placed, not refused); unknown stays refused
#[test]
fn a_released_id_reads_as_no_mark() {
    gate_on();
    TEST_GATED.with(|t| t.borrow_mut().clear());
    TEST_RELEASED.with(|t| *t.borrow_mut() = vec![ID.to_string()]);
    assert_eq!(mark_of(&json!({ "exp": ID })), Ok(None));
    assert_eq!(setup_problem(&json!({ "map": map("flat-ctf"), "exp": ID })), None);
    assert_eq!(room(&json!({ "exp": ID })).custom.exp, None);
    assert_eq!(setup_problem(&json!({ "map": map("flat-ctf"), "exp": "nosuch" })), Some(UNKNOWN));
    TEST_RELEASED.with(|t| t.borrow_mut().clear());
    assert_eq!(setup_problem(&json!({ "map": map("flat-ctf"), "exp": ID })), Some(UNKNOWN));
}

/// every in-room road ends at custom_admit (World's maps into the catalog) or change_map (the switch)
#[test]
fn in_room_switch_to_a_gated_mode_is_refused_without_the_mark() {
    gate_on();
    let gm = map("mini-boostball");
    // (unmarked: World's map is not admitted, and one already held is not switched to)
    let mut r = room(&json!({}));
    assert_eq!(r.custom_admit(&gm), Err(NOT_ALLOWED));
    r.next.catalog.insert("mini-boostball".into(), crate::room::nextgame::MapEntry { map: std::rc::Rc::new(gm.clone()), pu_kinds: json!([]), mode: "mini".into() });
    let before = r.map_def()["id"].clone();
    r.change_map("mini-boostball");
    assert_eq!(r.map_def()["id"], before);
    assert_ne!(before, "mini-boostball");
    // (marked: both)
    let mut m = room(&json!({ "exp": ID }));
    assert_eq!(m.custom_admit(&gm).as_deref(), Ok("mini-boostball"));
    m.change_map("mini-boostball");
    assert_eq!(m.map_def()["id"], "mini-boostball");
    // (a room marked for another experiment: refused too)
    TEST_GATED.with(|t| t.borrow_mut().push(("t-other".into(), "nosuchmini".into())));
    let mut o = room(&json!({ "exp": "t-other" }));
    assert_eq!(o.custom_admit(&gm), Err(NOT_ALLOWED));
}

#[test]
fn a_marked_rooms_record_says_exp() {
    gate_on();
    for (cfg, want) in [(json!({ "exp": ID }), json!(ID)), (json!({}), Value::Null)] {
        let mut r = room(&cfg);
        r.record_payload(&json!({ "winner": 1, "score": [0, 0] }), &[], false);
        let (_, body) = r.rec.out.take().expect("a record");
        let v: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["exp"], want);
    }
}

/// net.rs reads the mark from World's config alone, refuses the making, and keeps no replay of a marked room
#[test]
fn net_reads_the_mark_from_the_config_only() {
    let src = include_str!("net.rs");
    assert!(src.contains("crate::expgate::setup_problem(&cfg)") && src.contains("crate::expgate::from_setup(&mut room, cfg);"));
    assert!(src.contains("|| room.custom.exp.is_some() { None }"));
    assert_eq!(src.matches("custom.exp =").count() + include_str!("expgate.rs").matches("custom.exp =").count(), 1, "set in one place");
}

#[test]
fn only_staff_start_an_experiment_room() {
    gate_on();
    let mut r = room(&json!({ "exp": ID }));
    assert!(r.custom.exp.is_some(), "marked");
    let st = r.add_player("Staff", None, Some(1)).unwrap();
    let gu = r.add_player("Guest", None, Some(2)).unwrap();
    let at = |r: &Room, id: u8| r.players.iter().position(|p| p.id == id).unwrap();
    let (is, ig) = (at(&r, st), at(&r, gu));
    r.players[is].ext.user_id = Some(7);
    r.players[is].ext.staff = true;
    r.players[ig].ext.user_id = Some(8);
    assert!(may_start(&r, Some(is)), "staff starts");
    assert!(!may_start(&r, Some(ig)), "a guest does not, staff present");
    // staff leaves: nobody (and no timer) starts a round
    r.players[is].ext.staff = false;
    r.players[is].ext.user_id = None;
    assert!(!may_start(&r, None), "no staff: no start from the room's own paths");
    r.phase = PHASE_ENDED;
    r.start_countdown();
    assert_eq!(r.phase, PHASE_WARMUP, "back to the lobby, no countdown");
    r.custom_message(ig, "start", &json!({ "t": "start" }));
    assert_eq!(r.phase, PHASE_WARMUP, "a guest host's Start is refused");
    // staff back: starts
    r.players[is].ext.user_id = Some(7);
    r.players[is].ext.staff = true;
    r.custom_message(is, "start", &json!({ "t": "start" }));
    assert_ne!(r.phase, PHASE_WARMUP, "staff starts again");
    // control: an unmarked room
    let mut u = room(&json!({}));
    let g = u.add_player("Guest", None, Some(1)).unwrap();
    assert!(may_start(&u, u.players.iter().position(|p| p.id == g)), "an unmarked room: anyone the room lets start");
}

#[test]
fn rapier3d_room() {
    let cfg = json!({ "map": map("flat-ctf"), "exp": RAPIER3D });
    let info = |r: &Room| r.custom_info(&json!({ "proto": 25 }), "test");
    if !cfg!(all(feature = "space", floor_only)) {
        assert_eq!(setup_problem(&cfg), Some(UNKNOWN));
        assert!(!onespace(&room(&cfg)));
        return;
    }
    assert_eq!(setup_problem(&cfg), None);
    for bad in ["mini-boostball", "bi-hang-cave"] {
        assert_eq!(setup_problem(&json!({ "map": map(bad), "exp": RAPIER3D })), Some(NOT_ALLOWED), "{bad}");
    }
    let mut r = room(&cfg);
    assert!(onespace(&r));
    assert_eq!(info(&r)["settings"]["rules"]["jump"], json!(2));
    assert!(!r.jump_on());
    r.set_rules(serde_json::Map::from_iter([("jump".to_string(), json!(1))]));
    assert_eq!(info(&r)["settings"]["rules"]["jump"], json!(2));
    assert!(!r.jump_on());
    let i = info(&r);
    assert_eq!((i["onespace"].as_str(), i["proto"].as_u64()), (Some(ONESPACE_MODE), Some(25 + ONESPACE_PROTO_ADD as u64)));
    // (control: the same map unmarked, and a jump map unmarked, as before)
    let n = room(&json!({}));
    let i = info(&n);
    assert_eq!((i.get("onespace"), i["proto"].as_u64()), (None, Some(25)));
    let mut n = room(&json!({}));
    n.set_rules(serde_json::Map::from_iter([("jump".to_string(), json!(1))]));
    assert!(n.jump_on());
}

#[test]
fn rapier3d_refusal_line() {
    use crate::room::custom::{MAP_NEEDS_BACKUP, MAP_NO_3D};
    let plain = room(&json!({ "map": map("flat-ctf") }));
    assert_eq!(plain.map_refusal_line(NOT_ALLOWED), MAP_NEEDS_BACKUP);
    if !cfg!(all(feature = "space", floor_only)) {
        return;
    }
    let mut r = room(&json!({ "map": map("flat-ctf"), "exp": RAPIER3D }));
    assert_eq!(r.map_refusal_line(NOT_ALLOWED), MAP_NO_3D);
    assert_eq!(r.map_refusal_line("props"), MAP_NEEDS_BACKUP);
    assert_eq!(MAP_NO_3D, "This map does not work in a 3D test room yet.");
    for bad in ["mini-boostball", "bi-hang-cave"] {
        assert_eq!(r.custom_admit(&map(bad)), Err(NOT_ALLOWED), "{bad}");
    }
    r.next.catalog.insert("mini-x".into(), crate::room::nextgame::MapEntry { map: std::rc::Rc::new(map("mini-boostball")), pu_kinds: json!([]), mode: "mini".into() });
    assert!(r.held_map_refused("mini-x"));
    assert!(!r.held_map_refused("nope"));
}
