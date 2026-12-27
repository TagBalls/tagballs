//! Button walls ('d' shut until a linked button is held, 'D' open until one is) and low walls ('_', a hurdle), as
//! shared/physics.ts builds them and room.ts runs them.
//! - Low walls: on the ramp lips' body, after the ramps' edges, one Box per run along a row, CAT_LIP: solid to a ball on
//!   the ground and the rally ball, passed over in the air (air.rs's masks); the pre-solve leaves the contact as it is
//!   (physics.ts: a lip with `low` returns at once).
//! - Button walls: a 'bwall' feature each (map.ts, its state 1 shut, starting shutFirst), its own static body with a
//!   one-tile Box made in createWorld's feature loop (with the bumpers' posts, in feature order), off while open.
//!   Before each step a body follows its feature's state (physics.ts setButtonWalls: planck ends a disabled body's
//!   touches); a button's links reach it after gates and bombs (map.ts resolveLinks); Room.updateSwitches flips it from
//!   its first state while any linked button is held, pops a ball inside it as it shuts (gateTouch), the tag to a
//!   presser when a press shut it; and no ball spawns on or beside one, open or shut (spawnClear).
use super::{gate_touch, FeatKind, Room};
use serde_json::Value;

const CAT_LIP: i32 = 0x10;
pub(crate) const CAT_WALL: i32 = 0x1;
/// planck's polygon skin (Settings.polygonRadius: 2 × its linearSlop), as the facade gives every polygon
const SKIN: f32 = 0.01;

/// one button wall's body: its feature, body and shape handles, and whether it starts shut
#[derive(Clone, Debug)]
pub struct BWall {
    pub fi: usize,
    pub h: i32,
    pub sh: i32,
    pub shut_first: bool,
}

pub fn box_pts(hx: f64, hy: f64, cx: f64, cy: f64) -> [(f64, f64); 4] {
    [(hx + cx, -hy + cy), (hx + cx, hy + cy), (-hx + cx, hy + cy), (-hx + cx, -hy + cy)]
}
pub fn polygon(body: i32, pts: &[(f64, f64); 4]) -> i32 {
    let f: Vec<f32> = pts.iter().flat_map(|p| [p.0 as f32, p.1 as f32]).collect();
    unsafe { crate::tb2::tb_shape_polygon(body, f.as_ptr(), 4, SKIN) }
}
pub(crate) fn poly_json(pts: &[(f64, f64); 4]) -> Value {
    Value::Array(pts.iter().map(|p| serde_json::json!([p.0, p.1])).collect())
}

/// physics.ts buildBodies' low walls: a Box per run of '_' along each row, on the lips' body
pub fn low_walls(lip_body: i32, grid: &[Vec<char>], fr: f64, rest: f64, shapes: &mut Vec<Value>) {
    for (y, row) in grid.iter().enumerate() {
        let mut x = 0;
        while x < row.len() {
            if row[x] != '_' {
                x += 1;
                continue;
            }
            let mut e = x;
            while e + 1 < row.len() && row[e + 1] == '_' {
                e += 1;
            }
            let n = (e - x + 1) as f64;
            let pts = box_pts(n / 2.0, 0.5, x as f64 + n / 2.0, y as f64 + 0.5);
            let sh = unsafe {
                crate::tb2::tb_def(0.0, fr as f32, rest as f32, CAT_LIP, 65535, 0, 0);
                polygon(lip_body, &pts)
            };
            shapes.push(serde_json::json!({ "h": sh, "body": lip_body, "type": "static", "bullet": false, "kind": "lip", "sub": "low", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": false, "round": false, "shape": "polygon", "radius": null, "edge": null, "poly": poly_json(&pts) }));
            x = e + 1;
        }
    }
}

/// createWorld's feature loop for the posts and walls tb-rooms plays, in feature order (row by row): bumpers' posts
/// (bumpers.rs), button walls' bodies ('d' shut, 'D' open: set inactive at once) and the timed doors' bodies (doors.rs)
pub fn posts_with(w: i32, grid: &[Vec<char>], ph: &Value, fr: f64, rest: f64, shapes: &mut Vec<Value>, mut doors: Option<&mut super::doors::Doors>) -> (crate::bumpers::Bumpers, Vec<BWall>) {
    let mut b = crate::bumpers::Bumpers::of(ph);
    let mut walls = vec![];
    let mut fi = 0usize;
    for (y, row) in grid.iter().enumerate() {
        for (x, &c) in row.iter().enumerate() {
            match c {
                'O' => b.add(w, x, y, shapes),
                // (a timed door: doors.rs)
                't' | 'T' if doors.is_some() => doors.as_deref_mut().unwrap().add(w, x, y, (c == 'T') as u8, fr, rest, shapes),
                // (a white hole's core: holes.rs)
                'w' => b.add_core(w, x as f64 + 0.5, y as f64 + 0.5, ph, shapes),
                'd' | 'D' => {
                    let pts = box_pts(0.5, 0.5, x as f64 + 0.5, y as f64 + 0.5);
                    let shut_first = c == 'd';
                    let (h, sh) = unsafe {
                        let h = crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
                        crate::tb2::tb_def(0.0, fr as f32, rest as f32, CAT_WALL, 65535, 0, 0);
                        let sh = polygon(h, &pts);
                        if !shut_first {
                            crate::tb2::tb_body_enable(h, 0);
                        }
                        (h, sh)
                    };
                    shapes.push(serde_json::json!({ "h": sh, "body": h, "type": "static", "bullet": false, "kind": "wall", "sub": "bwall", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": false, "round": false, "shape": "polygon", "radius": null, "edge": null, "poly": poly_json(&pts) }));
                    // (its feature's index is filled in by the room from the feature list: `fi` counts walls here)
                    walls.push(BWall { fi, h, sh, shut_first });
                    fi += 1;
                }
                _ => {}
            }
        }
    }
    (b, walls)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the button walls' bodies off where they start open (the world was built with them so), and each matched to its
    /// feature (the n-th button wall feature in the map's order)
    pub(crate) fn bwalls_place(&mut self) {
        let fis: Vec<usize> = (0..self.feats.len()).filter(|&i| self.feats[i].kind == FeatKind::Bwall).collect();
        for k in 0..self.bwalls.len() {
            self.bwalls[k].fi = fis[k];
            let (h, on) = (self.bwalls[k].h, self.bwalls[k].shut_first);
            self.sim.bodies[h as usize].active = on;
        }
    }
    /// physics.ts setButtonWalls, before the step: each body shut while its feature's state isn't 0 (planck ends a
    /// disabled body's touches)
    pub(crate) fn set_button_walls(&mut self) {
        for k in 0..self.bwalls.len() {
            let w = self.bwalls[k].clone();
            let shut = self.feats[w.fi].s != 0;
            if self.sim.bodies[w.h as usize].active == shut {
                continue;
            }
            if !shut {
                self.sim.contacts.retain(|_, c| c.sa != w.sh && c.sb != w.sh);
            }
            self.sim.set_active(w.h, shut);
        }
    }
    /// Room.updateSwitches for a button wall: held by anyone (or a crate on one of its buttons, `by_crate`), it flips from
    /// its first state; shutting by a press gives the pressers the tag for a ball it pops; turning into a wall pops every
    /// live ball inside it
    pub(crate) fn bwall_switch(&mut self, gate: usize, buttons: &[usize], by_crate: bool) {
        let held = by_crate || buttons.iter().any(|&b| !self.pressed[b].is_empty());
        let shut_first = self.feats[gate].shut_first;
        // (a map script holding it wins over its buttons: scripts.gateCode, scriptroom.rs)
        let s = match self.script_gate(gate) {
            Some(c) => c,
            None => if shut_first != held { 1 } else { 0 },
        };
        if s != 0 && held && !shut_first {
            let by = self.pressers_of(buttons);
            self.gate_by.insert(gate, by);
        } else {
            self.gate_by.remove(&gate);
        }
        if s != 0 && self.feats[gate].s == 0 {
            let (gx, gy) = (self.feats[gate].x, self.feats[gate].y);
            for i in 0..self.players.len() {
                let p = &self.players[i];
                if !p.alive || p.h < 0 {
                    continue;
                }
                let b = self.sim.body(p.h);
                if gate_touch(b.px, b.py, self.ball_radius, gx, gy, None, self.phys.gate_inset) {
                    let killer = self.gate_killer(gate, i);
                    self.pop(i, killer, "gate", None);
                }
            }
        }
        self.set_feat(gate, s, 0);
    }
}
