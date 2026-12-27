//! Jump (MapDef.jump, shared/air.ts HOP, physics.ts hopWanted, startHop and airKeys): on a top-down map with Jump on,
//! Space (the action key with no action powerup and no split Jump key) or the Jump key hops a ball on the ground: up at
//! HOP.lift (the private rule jumpHeight scales it), z one step of it, in the air's collision group with the air's drag,
//! the dash rest set to HOP.rest (0). Held counts, not only a fresh press. Asked before the keys are applied, started
//! after them and the mode's drive. In the air the keys aren't read but the action key is still noted. The flight on a
//! flat map is air.ts stepAir's plain one (no ground under it: z and its climb under airGravity, landing at z 0), then
//! Room.airTouches for balls in the air. The air state is air.rs's (a flat Ground: Ground::flat), so the snapshot's air
//! block, the pre-solve's airMeet, the floor things passed over and the landing are the ramps' own.
use super::*;

/// air.ts HOP.lift, HOP.rest
const HOP_LIFT: f64 = 6.0;
const HOP_REST: u32 = 0;
/// constants.ts KEY_ACTION, KEY_JUMP, KEY_SPLIT
const KEY_ACTION: u32 = 16;
const KEY_JUMP: u32 = 128;
const KEY_SPLIT: u32 = 512;

/// the build's air.ts hopOn: a private game's rule, else the map's
pub(crate) fn jump_map(map: &Value, base: &Value) -> bool {
    // (never on a gravity map: its own jumps, gravity.rs)
    if super::gravity::map_gravity(map) > 0.0 {
        return false;
    }
    let private = base["isPrivate"].as_bool().unwrap_or(true);
    match base["settings"]["rules"]["jump"].as_f64().filter(|_| private) {
        Some(v) if v == 1.0 => true,
        Some(v) if v == 2.0 => false,
        _ => map["jump"].as_bool().unwrap_or(false),
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn jump_rules(&self) -> Option<&Value> {
        self.is_private.then(|| &self.settings["rules"]).filter(|r| r.is_object())
    }
    /// a Rapier 3D room (expgate.rs from_setup): today's hop off in its settings, so the page and its predictor read it
    pub(crate) fn hop_off(&mut self) {
        self.settings["rules"]["jump"] = serde_json::json!(2);
    }
    /// air.ts hopOn: the host's rule (1 on, 2 off), else the map's (never on a gravity map: its own jumps, gravity.rs)
    pub(crate) fn jump_on(&self) -> bool {
        // (nor in a Rapier 3D room, the first test: expgate.rs from_setup)
        if self.grav.is_some() || crate::expgate::onespace(self) {
            return false;
        }
        match self.jump_rules().and_then(|r| r["jump"].as_f64()) {
            Some(v) if v == 1.0 => true,
            Some(v) if v == 2.0 => false,
            _ => self.map_def["jump"].as_bool().unwrap_or(false),
        }
    }
    /// air.ts hopLift: the hop's upward speed for the jumpHeight rule's share of the height
    fn hop_lift(&self) -> f64 {
        let v = self.jump_rules().and_then(|r| r["jumpHeight"].as_f64()).unwrap_or(100.0);
        HOP_LIFT * (v / 100.0).min(3.0).max(0.5).sqrt()
    }
    /// physics.ts hopWanted (the ball on the ground, Jump on): able to steer, and the Jump key, or the action key with no
    /// action powerup and no split Jump key
    pub(crate) fn hop_wanted(&self, i: usize, keys: u32) -> bool {
        let p = &self.players[i];
        // (nor in a cannon, cannon.rs)
        if p.dash_cd > 0 || p.stun > 0 || p.frozen > 0 || p.pw.cn.can != 0 {
            return false;
        }
        if keys & KEY_JUMP != 0 {
            return true;
        }
        // (the action the power tick gave the ball this tick, BallPower.act: a Space that just set a Rolling Bomb off or
        // spent the last charge of something still counts as that, so it doesn't hop too)
        keys & KEY_SPLIT == 0 && keys & KEY_ACTION != 0 && p.pw.act == 0
    }
    /// physics.ts startHop on flat ground: up at the lift, a step of it high, in the air's group with its drag
    pub(crate) fn start_hop(&mut self, i: usize) {
        let lift = self.hop_lift();
        let (h, shape) = (self.players[i].h, self.players[i].shape);
        // (a shaped ball's every part and its angular drag, shapes.rs)
        let (parts, ang) = (self.sim.ball_shapes(h, shape), self.ball_ang_damping(h));
        let b = self.sim.body(h);
        let (qx, qy, vx, vy) = (b.px, b.py, b.vx, b.vy);
        // (on terrain the hop adds the climb the ball already had: air.ts groundVz; on the ball's own floor, layers.rs)
        let fl = self.players[i].pw.fl.floor;
        let Some(g) = self.sim.ground.as_mut() else { return };
        let gvz = if g.real() { let s = g.slope_l(fl, qx, qy); s.hx * vx + s.hy * vy } else { 0.0 };
        // (in an arena with a ceiling setFlying changes only the drag: every ball keeps meeting every other, shell.rs)
        let shell = g.shell;
        let sf = g.air_of(h).sf;
        g.air.insert(h, air::Air { z: lift * sim::DT, vz: lift + gvz, up: !shell, sf });
        let ad = g.air_damping;
        unsafe {
            if !shell {
                for &s in &parts {
                    crate::tb2::tb_shape_set_filter(s, air::CAT_AIR, air::CAT_WALL_AIR, 0);
                }
            }
            crate::tb2::tb_body_set_damping(h, ad as f32, ang as f32);
        }
        self.sim.bodies[h as usize].damping = ad;
        self.players[i].dash_cd = HOP_REST;
        self.hops += 1;
        if self.pred.is_some() {
            self.pred_hopped(i);
        }
    }
    /// air.ts stepAir with no ground, each live ball in the room's order: falling, landing at z 0; then Room.airTouches
    pub(crate) fn jump_after_step(&mut self) {
        for i in 0..self.players.len() {
            let h = self.players[i].h;
            // (a ball in the air on the Jump 3D engine is the engine's: room.rs space_tick)
            if !self.players[i].alive || h < 0 || self.j3_air(i) {
                continue;
            }
            let g = self.sim.ground.as_mut().unwrap();
            let mut a = g.air_of(h);
            if !(a.z > 0.0) {
                continue;
            }
            #[cfg(all(feature = "space", floor_only))]
            {
                self.hop_steps += 1;
            }
            a.vz -= g.g * sim::DT;
            a.z += a.vz * sim::DT;
            if a.z <= 0.0 {
                self.land(i);
            } else {
                g.air.insert(h, a);
            }
        }
        self.jump_touches();
    }
    /// Room.airTouches on a flat map: two balls in the air already overlapping that come to the same height meet now,
    /// once (only while air tags are on or a pair met last tick)
    pub(crate) fn jump_touches(&mut self) {
        let g = self.sim.ground.as_ref().unwrap();
        if g.met.is_empty() && !g.tags {
            return;
        }
        let was = std::mem::take(&mut self.sim.ground.as_mut().unwrap().met);
        let mut now = std::collections::HashSet::new();
        for i in 0..self.players.len() {
            let p = &self.players[i];
            if !p.alive || p.h < 0 || !self.flying(i) {
                continue;
            }
            let id = p.id;
            for o in self.sim.touching_balls(p.shape) {
                if o <= id {
                    continue;
                }
                let Some(j) = self.idx(o) else { continue };
                if !self.players[j].alive || self.players[j].h < 0 || !self.air_meet(i, j) {
                    continue;
                }
                let key = id as i64 * 1048576 + o as i64;
                now.insert(key);
                if !was.contains(&key) && !self.contacts.iter().any(|&(a, b)| (a == id && b == o) || (a == o && b == id)) {
                    self.contacts.push((id, o));
                }
            }
        }
        self.sim.ground.as_mut().unwrap().met = now;
    }
}
