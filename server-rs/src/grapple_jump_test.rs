//! grapple-jump's scenario tests (the rule is abilities.rs's, at the rope's catch): on a gravity map with Grapple, a
//! rope caught above a ball in the air gives back its air jump; the control (the rule off, as a page's predictor on a
//! room before grapple-jump: phys.grappleJump 0) leaves it spent.
use super::{base, Room, PHASE_PLAYING};
use serde_json::{json, Value};

const W: usize = 24;

/// a 24 by 16 gravity box with Grapple, a ceiling at row 0, a floor at row 15, a spawn each side
fn map() -> Value {
    let mut rows = vec!["#".repeat(W)];
    for y in 1..15 {
        let mut r: Vec<char> = format!("#{}#", ".".repeat(W - 2)).chars().collect();
        if y == 14 {
            r[2] = 'r';
            r[21] = 'b';
        }
        rows.push(r.into_iter().collect());
    }
    rows.push("#".repeat(W));
    json!({ "id": "grapple-jump-lab", "name": "Grapple jump lab", "author": "test", "mode": "ctf", "gravity": 11, "abilities": { "set": "grapple" }, "tiles": rows })
}
/// a private game, playing, one ball a side; `rule` the room's grapple-jump
fn room_of(rule: bool) -> Room {
    let m = map();
    let mut b: Value = base::game(&json!({ "map": m, "isPrivate": true, "settings": { "bots": false, "rules": {} } }));
    b["players"] = json!([{ "name": "P0", "team": 1 }, { "name": "P1", "team": 2 }]);
    let mut room = Room::from_map(&m, &b, &[1, 2]).expect("map engine");
    room.is_private = true;
    room.sim.grapple_jump = rule;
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
    // (the game's start built the sim again from the room's phys: the rule as asked, from here)
    room.sim.grapple_jump = rule;
    assert!(room.pz.ab.as_ref().is_some_and(|c| c.grapple != 0), "the map gives Grapple");
    room
}

/// ball 0 in the air 4 tiles under the ceiling, its air jump spent, holding the grapple key: once the rope catches the
/// ceiling its air jump is back (rule on), or still spent (control)
#[test]
fn a_rope_above_gives_back_the_air_jump() {
    for rule in [true, false] {
        let mut room = room_of(rule);
        let gk = room.pz.ab.as_ref().unwrap().grapple;
        let h = room.players[0].h;
        // (a few ticks in the air first: the step after a move from the floor still reads the floor's touch, which gives
        // the air jump back as a landing; the first cut's control failed on that, not on the rule)
        for _ in 0..3 {
            room.sim.set_transform(h, 6.0, 5.0, 0.0);
            room.sim.set_velocity(h, 0.0, 0.0);
            room.players[0].keys = 0;
            room.step();
        }
        room.sim.set_transform(h, 6.0, 5.0, 0.0);
        room.sim.set_velocity(h, 0.0, 0.0);
        room.players[0].gj.jump.air = false;
        room.players[0].pw.aim = 0;
        let mut caught = false;
        for _ in 0..6 {
            room.players[0].keys = gk;
            room.step();
            if room.players[0].pw.ab.as_ref().is_some_and(|s| s.hook.is_some()) {
                caught = true;
                break;
            }
        }
        assert!(caught, "rule {rule}: the rope caught the ceiling");
        let hook = room.players[0].pw.ab.as_ref().unwrap().hook.unwrap();
        assert!(hook.1 < room.sim.body(h).py, "rule {rule}: caught above");
        assert_eq!(room.players[0].gj.jump.air, rule, "rule {rule}: the air jump back only with the rule");
    }
}

/// a server's phys has no grappleJump: on; a page's predictor with phys.grappleJump 0 (RoomInfo.gj absent): off
#[test]
fn the_switch_from_phys() {
    assert!(super::abilities::grapple_jump_of(&json!({})));
    assert!(super::abilities::grapple_jump_of(&json!({ "grappleJump": 1 })));
    assert!(!super::abilities::grapple_jump_of(&json!({ "grappleJump": 0 })));
}
