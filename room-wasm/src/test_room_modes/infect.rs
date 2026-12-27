//! (test build only, the tb-rooms binary's tests: declared by one cfg'd line in server-rs/src/main.rs, where the room,
//! the goldens' open and the bot brain all are) Infection's hold to turn played by bots: MODES-PACK §11 Brief 2's
//! scenario. Not a test act: nothing here is in the shipped module.
use serde_json::json;
use crate::room::{Room, PHASE_ENDED, PHASE_OVERTIME, PHASE_PLAYING};

const ZOMBIE: u8 = 1;
const HUMAN: u8 = 2;

/// the scenario (MODES-PACK §11 Brief 2): the gravity Infection test map (maps/bpe-infect-g-objitem.json: platforms,
/// ledges and walls), 4 bots from the brain, hold to turn on (1 s): at least one survivor turns by a hold, and every
/// turn comes at the end of a full hold, none from a single touch. (A flat open floor is no test: a survivor at full
/// speed outruns a zombie there, the longest hold in 2 minutes 18 ticks, short of even a 0.5 s hold.)
#[test]
fn gravity_bots_turn_by_hold() {
    let def: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/bpe-infect-g-objitem.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    assert!(def["gravity"].as_f64().unwrap_or(0.0) > 0.0 && def["mode"] == "infect");
    let settings = json!({ "teamSize": 2, "timeLimitMin": 2, "capLimit": 0, "mercy": 0, "bots": true, "botLevel": "expert", "rules": { "infectHold": 2 } });
    let spec = json!({ "map": def, "isPrivate": true, "settings": settings, "name": "t", "id": "infect-hold-bots", "code": "x", "region": "", "seed": 11, "t0": 1_794_830_400_000.0f64 });
    let mut b = crate::room::base::game(&spec);
    if let Some(m) = b.as_object_mut() {
        m.remove("lobby");
    }
    b["fillTo"] = json!(2);
    let mut room: Room = crate::goldens::open(&b);
    let mut brain = crate::brain_rs::world::World::new(11);
    let (mut by_hold, mut bots_seen, mut linked, mut moved, mut heard, mut top) = (0, 0usize, 0u32, 0.0f64, 0u32, 0u32);
    for _ in 0..(60 * 150) {
        if let Some(link) = room.brain.as_mut() {
            linked += 1;
            link.serve = true;
            let outs = std::mem::take(&mut link.out);
            for m in outs {
                let (text, d) = match m { crate::brain::Out::Text(s) => (true, s.into_bytes()), crate::brain::Out::Bin(b) => (false, b) };
                if let Some(a) = brain.on_message(text, &d) {
                    heard += 1;
                    room.brain.as_mut().unwrap().heard(&a);
                }
            }
            // (the brain in process answers at once: bench.rs)
            room.brain.as_mut().unwrap().ready = true;
        }
        bots_seen = bots_seen.max(room.players.iter().filter(|p| p.bot.is_some() && p.team != 0).count());
        // (each pair's hold before the step: a turn must come from a full one)
        let (len, before): (u32, Vec<(u8, u8, u32)>) = room.infect.as_ref().map_or((0, vec![]), |m| {
            let (l, h) = m.hold_now();
            (l, h.to_vec())
        });
        top = top.max(before.iter().map(|x| x.2).max().unwrap_or(0));
        let humans: Vec<u8> = room.players.iter().filter(|p| p.team == HUMAN).map(|p| p.id).collect();
        let counting = room.phase == PHASE_PLAYING || room.phase == PHASE_OVERTIME;
        room.step();
        for id in humans {
            if counting && room.players.iter().any(|p| p.id == id && p.team == ZOMBIE) {
                let had = before.iter().filter(|x| x.0 == id).map(|x| x.2).max().unwrap_or(0);
                assert!(had + 3 >= len, "a turn without a full hold: {id} after {had} of {len}");
                by_hold += 1;
            }
        }
        moved += room.players.iter().filter(|p| p.h >= 0).map(|p| { let b = room.sim.body(p.h); b.vx.abs() + b.vy.abs() }).sum::<f64>();
        if room.phase == PHASE_ENDED {
            break;
        }
    }
    assert!(bots_seen >= 4, "4 bots played ({bots_seen})");
    let teams: Vec<(u8, u8, bool)> = room.players.iter().map(|p| (p.id, p.team, p.bot.is_some())).collect();
    assert!(by_hold >= 1, "no survivor turned by a hold: tick {} phase {} score {:?} teams {teams:?} hold {:?} linked {linked} heard {heard} moved {moved:.0} top {top}", room.tick, room.phase, room.score, room.infect.as_ref().map(|m| m.hold_now().0));
}
