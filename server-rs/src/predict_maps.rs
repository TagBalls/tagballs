//! The page's predictor on maps with ground (W9m, map kinds; room-wasm `pred_air*`): ramps, kickers and terrain, Jump's
//! hops and every flight. The room's own step plays them (step_move: physics.ts groundBefore's ground_before, the hop,
//! the air's after-step); what the page's world has besides the bodies is each ball's height (air.ts Air: z, its climb,
//! an arena's surface flag), whether its fixture is in the air's collision group, its drag (setFlying, land,
//! shellDamping) and the Jump key as held (BallPower.jumpKey). The page tells it where its reconcile changed one of them
//! (`air`), and reads them back after each step (`air_rows`) with what the step did for its sounds (client.ts onAir: a
//! launch off a ramp, a landing and the fall it came down with, a hop). Nothing a server plays reads this file:
//! Room.pred is never set on a server.
use super::super::air::{Air, CAT_AIR, CAT_WALL_AIR};
use super::super::*;
use super::Pred;

/// a ball's air row (`air_rows`): id, z, vz, sf, in the air's collision group (1/0), the body's linear drag, the Jump
/// key held (1/0), what the step did for its sounds (0 nothing, AIR_LAUNCH, AIR_LAND), the climb going into the step's
/// flight (the landing's fall), whether it hopped (1/0), the air jumps its 3D engine flight has used (0 when not in
/// one; j3aj)
pub const AIR_ROW: usize = 11;
pub const AIR_LAUNCH: f64 = 1.0;
pub const AIR_LAND: f64 = 2.0;

/// what the predictor's room notes of the air in a step, for the page (PredRoom.air)
#[derive(Default)]
pub struct PredAir {
    /// just before the step's flight (step_move's air_after_step): each ball's body, whether it was in the air then and
    /// its climb (stepAir's `was` and the landing's fall)
    pre: Vec<(i32, bool, f64)>,
    /// the bodies that left a ramp's high edge in the step (air.rs Ground.launched before the flight: stepAir's 'launch'
    /// when still in the air after it)
    went: Vec<i32>,
    /// the balls that hopped in the step (jump.rs start_hop: client.ts's own hop sound)
    pub hops: Vec<u8>,
    /// the bodies an arena with a ceiling flew in the step, off a park's floor (shell.rs shell_air: shellAir's sound is
    /// then a hard landing's, not stepAir's), and whether it landed hard
    shell: Vec<(i32, bool)>,
    /// the air rows after the last step
    rows: Vec<f64>,
    /// cannons: each ball's body, cannon and charge after the inputs, before the world's step (cannon.rs cannons_before:
    /// client.ts stepAll's canWas and chgWas, read there for your ball's cannon sounds)
    can_pre: Vec<(i32, u32, i64)>,
    /// the cannon rows after the last step
    can_rows: Vec<f64>,
}

/// a ball's cannon row (`can_rows`, on a map with cannons): id, then pieces.ts PieceState's cannon part (can, aim, chg,
/// cin, rest, from, cturn, ck0), then its cannon and charge after the inputs (canWas, chgWas)
pub const CAN_ROW: usize = 11;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// step_move just before the step's flight, on the page's predictor (room.rs): each ball as the flight finds it
    pub(crate) fn pred_air_before(&mut self) {
        let Some(g) = self.sim.ground.as_ref() else { return };
        let (mut pre, mut went) = (vec![], vec![]);
        for p in &self.players {
            if p.h < 0 {
                continue;
            }
            let a = g.air_of(p.h);
            pre.push((p.h, a.z > 0.0, a.vz));
            if g.launched.contains(&p.h) {
                went.push(p.h);
            }
        }
        let pa = &mut self.pred.as_mut().unwrap().air;
        pa.pre = pre;
        pa.went = went;
    }
    /// shell.rs shell_air on the page's predictor, after the arena's move: the body and whether it landed hard
    pub(crate) fn pred_shell_air(&mut self, h: i32, hard: bool) {
        if let Some(pr) = self.pred.as_mut() {
            pr.air.shell.push((h, hard));
        }
    }
    /// cannon.rs cannons_before on the page's predictor: each ball's cannon and charge after the inputs
    pub(crate) fn pred_can_before(&mut self) {
        let pre = self.players.iter().filter(|p| p.h >= 0).map(|p| (p.h, p.pw.cn.can, p.pw.cn.chg)).collect();
        if let Some(pr) = self.pred.as_mut() {
            pr.air.can_pre = pre;
        }
    }
    /// jump.rs start_hop on the page's predictor: the ball noted
    pub(crate) fn pred_hopped(&mut self, i: usize) {
        let id = self.players[i].id;
        if let Some(pr) = self.pred.as_mut() {
            pr.air.hops.push(id);
        }
    }
}

impl Pred {
    /// a ball's height as the page's world has it now (reconcile: the snapshot's z and climb, setFlying, land; an arena's
    /// block and shellDamping), each a no-op where nothing changed: z, vz, sf, in the air's collision group or not (its
    /// fixtures' filter: the air's, else the ball's own), its linear drag, and the Jump key as held
    #[allow(clippy::too_many_arguments)]
    pub fn air(&mut self, id: u8, z: f64, vz: f64, sf: u8, up: bool, damping: f64, jump_key: bool) {
        let Some(i) = self.idx(id) else { return };
        self.room.players[i].pw.jump_key = jump_key;
        let (h, shape, cat, mask, group) = { let p = &self.room.players[i]; (p.h, p.shape, p.cat, p.mask, p.group) };
        if h < 0 {
            return;
        }
        let Some(g) = self.room.sim.ground.as_mut() else { return };
        let was = g.air_of(h);
        g.air.insert(h, Air { z, vz, up, sf });
        #[cfg(all(feature = "space", floor_only))]
        self.j3_air_row(h, Air { z, vz, up, sf }, was);
        if was.up != up {
            for s in self.room.sim.ball_shapes(h, shape) {
                unsafe {
                    if up {
                        crate::tb2::tb_shape_set_filter(s, CAT_AIR, CAT_WALL_AIR, 0);
                    } else {
                        crate::tb2::tb_shape_set_filter(s, cat, mask, group);
                    }
                }
            }
        }
        if self.room.sim.bodies[h as usize].damping != damping {
            let ang = self.room.ball_ang_damping(h);
            unsafe { crate::tb2::tb_body_set_damping(h, damping as f32, ang as f32) };
            self.room.sim.bodies[h as usize].damping = damping;
        }
    }
    /// the air jumps the server says ball `id`'s 3D engine flight has used (the snapshot's air jumps block, j3aj), sent
    /// with its height row (Pred::air first); the page sends -1 when its server did not say (no call)
    pub fn air_aj(&mut self, id: u8, aj: u8) {
        let Some(i) = self.idx(id) else { return };
        let h = self.room.players[i].h;
        if h < 0 {
            return;
        }
        #[cfg(all(feature = "space", floor_only))]
        self.j3_air_aj(h, aj);
        #[cfg(not(all(feature = "space", floor_only)))]
        let _ = aj;
    }
    /// a ball's cannon state as the page's world has it now (syncPower from the snapshot's piece and cannon blocks, a
    /// pop's resetPower): pieces.ts PieceState's cannon part, and with it what syncPower and the room set by it: gravity
    /// off inside, and the pre-solve's list of balls in a cannon (sim.rs canned: they touch nothing)
    #[allow(clippy::too_many_arguments)]
    pub fn can(&mut self, id: u8, can: u32, aim: i64, chg: i64, cin: i64, rest: i64, from: u32, cturn: i64, ck0: u32) {
        let Some(i) = self.idx(id) else { return };
        let h = self.room.players[i].h;
        let s = &mut self.room.players[i].pw.cn;
        let was = s.can;
        *s = super::super::cannon::CanState { can, aim, chg, cin, rest, from, cturn, ck0 };
        if h < 0 || (was != 0) == (can != 0) {
            return;
        }
        unsafe { crate::tb2::tb_body_set_gravity_scale(h, if can != 0 { 0.0 } else { 1.0 }) };
        self.room.sim.canned.retain(|&b| b != h);
        if can != 0 {
            self.room.sim.canned.push(h);
        }
    }
    /// a cannon's kept aim as the page has it (cannon-keep: the snapshot's cannon aim block, a cannon not in it on its
    /// first aim), where the next ball taken in starts
    pub fn can_aim(&mut self, n: u32, aim: i64) {
        if let Some(c) = (n as usize).checked_sub(1).and_then(|i| self.room.cannons.get_mut(i)) {
            c.aim = aim;
        }
    }
    /// after a step (Pred::step): every ball's air row, and the step's notes cleared; nothing on a map without ground
    pub fn air_after(&mut self) {
        let r = &mut self.room;
        let pa = &mut r.pred.as_mut().unwrap().air;
        pa.rows.clear();
        let (pre, went, hops, shell) = (std::mem::take(&mut pa.pre), std::mem::take(&mut pa.went), std::mem::take(&mut pa.hops), std::mem::take(&mut pa.shell));
        let Some(g) = r.sim.ground.as_ref() else { return };
        let mut rows = std::mem::take(&mut r.pred.as_mut().unwrap().air.rows);
        for p in &r.players {
            if p.h < 0 {
                continue;
            }
            let a = g.air_of(p.h);
            let (was, vz0) = pre.iter().find(|x| x.0 == p.h).map_or((false, 0.0), |x| (x.1, x.2));
            // (stepAir: 'launch' off a ramp's high edge while still up after the flight, 'land' down from the air; an
            // arena's own flight: 'land' on a hard landing only, shellAir)
            let what = if let Some(&(_, hard)) = shell.iter().find(|x| x.0 == p.h) {
                if hard { AIR_LAND } else { 0.0 }
            } else if went.contains(&p.h) && a.z > 0.0 {
                AIR_LAUNCH
            } else if was && !(a.z > 0.0) && p.alive {
                AIR_LAND
            } else {
                0.0
            };
            #[cfg(all(feature = "space", floor_only))]
            let aj = r.eng.as_ref().and_then(|e| e.airborne(p.h)).map_or(0, |x| x.air_jumps_used);
            #[cfg(not(all(feature = "space", floor_only)))]
            let aj = 0u8;
            rows.extend_from_slice(&[p.id as f64, a.z, a.vz, a.sf as f64, a.up as u8 as f64, r.sim.bodies[p.h as usize].damping, p.pw.jump_key as u8 as f64, what, vz0, hops.contains(&p.id) as u8 as f64, aj as f64]);
        }
        r.pred.as_mut().unwrap().air.rows = rows;
    }
    /// after a step: every ball's cannon row, on a map with cannons (none without)
    pub fn can_after(&mut self) {
        let r = &mut self.room;
        let pa = &mut r.pred.as_mut().unwrap().air;
        let pre = std::mem::take(&mut pa.can_pre);
        let mut rows = std::mem::take(&mut pa.can_rows);
        rows.clear();
        if !r.cannons.is_empty() {
            for p in &r.players {
                if p.h < 0 {
                    continue;
                }
                let s = &p.pw.cn;
                let (cw, gw) = pre.iter().find(|x| x.0 == p.h).map_or((s.can, s.chg), |x| (x.1, x.2));
                rows.extend_from_slice(&[p.id as f64, s.can as f64, s.aim as f64, s.chg as f64, s.cin as f64, s.rest as f64, s.from as f64, s.cturn as f64, s.ck0 as f64, cw as f64, gw as f64]);
            }
        }
        r.pred.as_mut().unwrap().air.can_rows = rows;
    }
    /// the cannon rows after the last step (CAN_ROW numbers each)
    pub fn can_rows(&self) -> &[f64] {
        &self.room.pred.as_ref().unwrap().air.can_rows
    }
    /// the air rows after the last step (AIR_ROW numbers each; none on a map without ground)
    pub fn air_rows(&self) -> &[f64] {
        &self.room.pred.as_ref().unwrap().air.rows
    }
}
