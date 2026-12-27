//! Timed doors ('t' open first, 'T' shut first), as shared/map.ts and physics.ts make them and room.ts runs them.
//! - map.ts doorOpenAt: off the game clock, TIMING.doorOpen ticks open then TIMING.doorShut shut, a 'T' door half a cycle
//!   on; a 'door' feature each (phase 0 or 1), its state always 1.
//! - physics.ts buildBodies: in createWorld's feature loop (with the bumpers' posts and button walls, in feature order:
//!   bwalls.rs posts_with), one static body per phase, made at its first door, a one-tile Box fixture per door
//!   (kind wall, sub door: quiet, held by a hook, sim.rs). setDoors after the bodies: a body is on only while its doors
//!   are shut, set from tick 0 when the world is built and from the step's tick before each step (planck ends a disabled
//!   body's touches).
//! - room.ts doorsShut, before the step: a door shutting this tick pops every live ball on its floor touching it
//!   (gateTouch, the plain ball radius), as a gate does.
//! - No ball spawns or lands a Swap on or beside a door, open or shut (Room.spawnClear); a Blink never lands in a shut
//!   one (physics.ts clearAt, by the world's tick: the last step's); a Swap needs a line no shut door crosses
//!   (swap.ts lineClear, by the room's tick): moves.rs.
use super::{gate_touch, FeatKind, Room};
use serde_json::Value;

/// constants.ts TIMING.doorOpen, doorShut (3 s each)
const DOOR_OPEN: i64 = 180;
const DOOR_SHUT: i64 = 180;

/// map.ts doorOpenAt
pub fn open_at(tick: u32, phase: u8) -> bool {
    let cycle = DOOR_OPEN + DOOR_SHUT;
    let k = (((tick as i64 + if phase != 0 { DOOR_OPEN } else { 0 }) % cycle) + cycle) % cycle;
    k < DOOR_OPEN
}
/// a door tile's phase ('t' 0, 'T' 1)
pub fn phase_of(c: char) -> Option<u8> {
    match c {
        't' => Some(0),
        'T' => Some(1),
        _ => None,
    }
}

/// the map's doors: each phase's body, the door features (index, phase) and the world's tick (physics.ts ex.tick: the
/// last step's, 0 from the build)
#[derive(Clone, Debug, Default)]
pub struct Doors {
    pub bodies: [Option<i32>; 2],
    pub feats: Vec<(usize, u8)>,
    pub tick: u32,
}

impl Doors {
    /// buildBodies' feature loop for a door: its phase's body (made at the first), then its Box
    pub fn add(&mut self, w: i32, x: usize, y: usize, phase: u8, fr: f64, rest: f64, shapes: &mut Vec<Value>) {
        let pts = super::bwalls::box_pts(0.5, 0.5, x as f64 + 0.5, y as f64 + 0.5);
        let h = *self.bodies[phase as usize].get_or_insert_with(|| unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) });
        let sh = unsafe {
            crate::tb2::tb_def(0.0, fr as f32, rest as f32, super::bwalls::CAT_WALL, 65535, 0, 0);
            super::bwalls::polygon(h, &pts)
        };
        shapes.push(serde_json::json!({ "h": sh, "body": h, "type": "static", "bullet": false, "kind": "wall", "sub": "door", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": false, "round": false, "shape": "polygon", "radius": null, "edge": null, "poly": super::bwalls::poly_json(&pts) }));
    }
    /// setDoors(ex, 0) once the bodies are built: an open phase's body off
    pub fn start(&mut self) {
        for ph in 0..2u8 {
            if let Some(h) = self.bodies[ph as usize] {
                if open_at(0, ph) {
                    unsafe { crate::tb2::tb_body_enable(h, 0) };
                }
            }
        }
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the doors' features, by phase, and their bodies' states as the build left them (tick 0)
    pub(crate) fn doors_place(&mut self) {
        // (each door's tile on its own layer's grid: layers.rs)
        let feats: Vec<(usize, u8)> = (0..self.feats.len()).filter(|&i| self.feats[i].kind == FeatKind::Door).map(|i| {
            let f = &self.feats[i];
            (i, phase_of(self.grid_on(f.layer)[f.y as usize][f.x as usize]).unwrap_or(0))
        }).collect();
        self.doors.feats = feats;
        self.doors.tick = 0;
        for ph in 0..2u8 {
            if let Some(h) = self.doors.bodies[ph as usize] {
                self.sim.bodies[h as usize].active = !open_at(0, ph);
            }
        }
    }
    /// physics.ts setDoors(ex, tick) at the step: each phase's body on while its doors are shut
    pub(crate) fn set_doors(&mut self) {
        self.doors.tick = self.tick;
        for ph in 0..2u8 {
            let Some(h) = self.doors.bodies[ph as usize] else { continue };
            let shut = !open_at(self.tick, ph);
            if self.sim.bodies[h as usize].active != shut {
                self.sim.set_active(h, shut);
            }
        }
    }
    /// room.ts doorsShut: a door shutting this tick pops any live ball on its floor still in it
    pub(crate) fn doors_shut(&mut self) {
        let t = self.tick;
        for k in 0..self.doors.feats.len() {
            let (fi, ph) = self.doors.feats[k];
            if t == 0 || !open_at(t - 1, ph) || open_at(t, ph) {
                continue;
            }
            let (fx, fy, fl) = (self.feats[fi].x, self.feats[fi].y, self.feats[fi].layer);
            for i in 0..self.players.len() {
                let p = &self.players[i];
                if !p.alive || p.h < 0 || p.pw.fl.floor != fl {
                    continue;
                }
                let b = self.sim.body(p.h);
                if gate_touch(b.px, b.py, self.ball_radius, fx, fy, None, self.phys.gate_inset) {
                    self.pop(i, None, "gate", None);
                }
            }
        }
    }
    /// a shut door's tile at the world's tick (physics.ts clearAt) or at `tick` (swap.ts lineClear)
    pub(crate) fn door_shut_at(c: char, tick: u32) -> bool {
        phase_of(c).map_or(false, |ph| !open_at(tick, ph))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn doors_take_turns() {
        // (a 't' door open for its first 3 s, a 'T' door shut then)
        assert!(open_at(0, 0) && !open_at(0, 1));
        assert!(open_at(179, 0) && !open_at(180, 0) && open_at(180, 1));
        assert!(!open_at(359, 0) && open_at(360, 0) && !open_at(360, 1));
    }
}
