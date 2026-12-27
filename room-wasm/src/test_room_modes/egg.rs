//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line in server-rs/src/egg.rs, so it can call
//! Eggball.give) `(room.egg as any).give(p, 'catch')` on a TypeScript room: the egg is theirs, as the room's own give
//! hands it (room-wasm/src/test_room_modes.rs giveEgg).
use super::*;

/// the room's give(i, how): false when there is no egg, or the how isn't one the room says
pub(crate) fn give(room: &mut Room, i: usize, how: &str, by: Option<u8>) -> bool {
    let how: &'static str = match how {
        "catch" => "catch",
        "intercept" => "intercept",
        "pass" => "pass",
        "bank" => "bank",
        "tackle" => "tackle",
        "kickoff" => "kickoff",
        "stall" => "stall",
        _ => return false,
    };
    if room.eggs.egg.is_none() || !room.players[i].alive {
        return false;
    }
    room.egg_give(i, how, by);
    true
}

/// (Eggball.goal) the room's own goal for the scorer's team, `points` (1, or a bank shot's 2), with its win check: the
/// cap limit or overtime's next point ends it (a TypeScript test's room.addPoint(team, n) had no scorer; the Rust room
/// scores only from a goal)
pub(crate) fn goal(room: &mut Room, i: usize, points: u32) -> bool {
    let team = room.players[i].team;
    if room.eggs.egg.is_none() || !(team == 1 || team == 2) || points == 0 {
        return false;
    }
    room.egg_goal(team, points, vec![i]);
    true
}
