//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line after server-rs/src/air.rs's last line, so it
//! sees the air module's private items) a ball lifted into the air as the room lifts one: air.rs take_off (the air's
//! collision group and drag, z a hair over the ground at the climb `vz`), then its height and its arena-surface flag
//! as a TypeScript test set them. No rule here: the room's own take_off does the lift.
use super::*;

/// lift ball index `i` to height `z` climbing at `vz` (sf: on an arena's shell); false on a map with no ground or a
/// ball with no body
pub(crate) fn lift(room: &mut crate::room::Room, i: usize, z: f64, vz: f64, sf: Option<u8>) -> bool {
    let h = room.players[i].h;
    if h < 0 {
        return false;
    }
    let Some(mut g) = room.sim.ground.take() else { return false };
    room.take_off(&mut g, i, vz, false);
    if let Some(a) = g.air.get_mut(&h) {
        a.z = z.max(1e-6);
        a.vz = vz;
        if let Some(s) = sf {
            a.sf = s;
        }
    }
    room.sim.ground = Some(g);
    true
}
