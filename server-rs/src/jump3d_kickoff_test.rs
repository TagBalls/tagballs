//! (test build only) the Jump 3D real-mode test of Boostball's kickoff (jump3d_modes_test.rs has the rest and the
//! shared checks; here as boostball's child for the mode's own data: bb_ref, bb)
use super::super::jump3d_modes_test::{finish, judge, lead, live, map_file, step_keys, xy, Out};
use super::super::ball_stand_test::place;
use serde_json::json;

/// Boostball kickoff (boostball.rs bb_kickoff, bb_kickoff_spots), the Bowl: red scores (the big ball dropped on blue's
/// net, as boostball_blast_test), and P0 jumps so it is in the air the tick the kickoff puts everyone on a spot
#[test]
fn j3mode_boostball_kickoff() {
    let map = map_file("mini-boostball-bowl");
    let run = |rule: u32, jump_at: Option<u32>| -> (Out, u32) {
        let (mut room, b, ks) = live(&map, &[1, 2], rule, json!({}));
        for (n, &k) in ks.iter().enumerate() {
            place(&mut room, k, 20.0 + 4.0 * n as f64, 9.0, 0.0, 0.0);
        }
        let net = room.bb_ref().unwrap().goals[1];
        let bh = room.bb_ref().unwrap().h;
        room.sim.set_transform(bh, net.0, net.1, 0.0);
        room.sim.set_velocity(bh, 0.0, 0.0);
        room.bb().last_touch = room.players[ks[0]].id;
        let s0 = room.score[0];
        room.step();
        assert_eq!(room.score[0], s0 + 1, "red scored");
        // (the kickoff's tick: the first P0 moves over a tile in one tick once the blast has died down)
        let mut last = xy(&room, ks[0]);
        for n in 0..1200 {
            if jump_at == Some(room.tick + 5) {
                lead(&mut room, ks[0], 4, 0, &format!("kickoff rule {rule}"));
                last = xy(&room, ks[0]);
            }
            step_keys(&mut room, &[]);
            let now = xy(&room, ks[0]);
            let jump = ((now.0 - last.0).powi(2) + (now.1 - last.1).powi(2)).sqrt();
            last = now;
            if n > 30 && jump > 1.0 {
                let t = room.tick;
                return (finish("kickoff", rule, &map, &b, &mut room, ks[0]), t);
            }
        }
        panic!("no kickoff");
    };
    let (_, t) = run(1, None);
    let (on, t1) = run(1, Some(t));
    let (off, t0) = run(0, Some(t));
    assert_eq!((t1, t0), (t, t), "the kickoff at the same tick");
    judge("kickoff", &on, &off, 0.01);
}

