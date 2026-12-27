//! The page's predictor with the Jump 3D rule (feature space): the room's own engine (engine/) runs in the predictor's
//! room as in the server's, so the page's own ball leaves by jump, steps in the Space, double jumps, lands and falls
//! off an open edge as the server's does. A replay (a step whose tick is not the last one's next) first loads the
//! engine as it was after the tick before, with each ball's floor side (its floor body enabled or not, the body
//! cache's air flag, its height): invariant 7.
use super::predict::Pred;
use std::collections::VecDeque;

/// ticks kept: predict_back.rs's
const HIST: usize = 96;

/// per tick: the engine (None before it was made), then each ball's handle, air flag, floor body enabled, height
#[derive(Default)]
pub struct PredJ3 {
    hist: VecDeque<(u32, Option<crate::engine::Saved>, Vec<(i32, bool, bool, Option<super::air::Air>)>)>,
    last: Option<u32>,
    /// the page's corrections since the last step of a ball that was in the air (Pred::set: its handle; Pred::air:
    /// its height row), taken after the rewind (j3_fix): the server's snapshot wins over the kept flight
    fix: Vec<i32>,
    fixz: Vec<(i32, super::air::Air)>,
    /// every ball Pred::set since the last step with the engine made, and its height row then (the page's newest):
    /// a correction with no height row says the server's height is that one (rustPredictMaps.ts push sends the row
    /// only when it differs from the page's newest)
    seen: Vec<(i32, super::air::Air)>,
    /// each ball's height on the page before the first height row since the last step (Pred::air writes the row at
    /// once): the page's own at the row's tick when the step does not rewind
    was: Vec<(i32, super::air::Air)>,
    /// the step rewound (j3_rewind loaded a kept tick): the room's heights are the page's at the row's tick
    rew: bool,
    /// the rule the page had when its first correction since the last step came (Pred::set or Pred::air): for a page
    /// that never stepped, the rule of the row's tick (a flip told later plays from the next step)
    told: Option<bool>,
    /// the step rewound past the oldest kept tick
    lost: bool,
    /// the air jumps the server says each ball's flight has used, sent with its height row (Pred::air_aj: the
    /// snapshot's air jumps block, j3aj), taken by j3_fix into Engine::enter and Engine::put
    fixaj: Vec<(i32, u8)>,
}

impl Pred {
    /// (rroom-knock) Pred::contacts' rows for the 3D world's touching contacts with a ball in them, a ball's own and a
    /// wall's (a side with no moving body, its normal within 45 degrees of level: the floor and slabs are not walls),
    /// in the floor's numbers (client.ts rpClanks): each side's kind and ball id (a wall's own material 0: the tile's),
    /// the level normal from the first side to the second, the point count and where the ball meets it
    pub(crate) fn j3_contacts(&self, o: &mut Vec<f64>) {
        use rapier3d::prelude::*;
        let r = &self.room;
        let Some(e) = r.eng.as_ref() else { return };
        let w = &e.space.w;
        let id_of = |rb: Option<RigidBodyHandle>| -> Option<u8> {
            let rb = rb?;
            let h = e.air.iter().find(|a| a.rb == rb)?.h;
            r.players.iter().find(|p| p.h == h && p.alive).map(|p| p.id)
        };
        let rad = crate::space::BALL_RADIUS as f64;
        for p in w.narrow_phase.contact_pairs() {
            if !p.has_any_active_contact() {
                continue;
            }
            let PairContacts::Rigid(rc) = &p.contacts else { continue };
            let Some(m) = rc.manifolds.iter().find(|m| m.points.iter().any(|c| c.dist <= 0.0 || c.data.impulse > 0.0)) else { continue };
            let (n, n2) = (m.data.normal, (m.data.normal.x * m.data.normal.x + m.data.normal.y * m.data.normal.y) as f64);
            // (level enough to be a wall or a ball's side: not the floor under a ball)
            if n2 < 0.5 {
                continue;
            }
            let k = n2.sqrt();
            let (nx, ny) = (n.x as f64 / k, n.y as f64 / k);
            let (ia, ib) = (id_of(m.data.rigid_body1), id_of(m.data.rigid_body2));
            let moving = |b: Option<RigidBodyHandle>| b.is_some_and(|h| w.bodies.get(h).is_some_and(|x| x.is_dynamic()));
            let at = |b: Option<RigidBodyHandle>| b.and_then(|h| w.bodies.get(h)).map(|x| (x.translation().x as f64, x.translation().y as f64));
            let row = match (ia, ib) {
                (Some(a), Some(b)) => [0.0, a as f64, 0.0, b as f64],
                (Some(a), None) if !moving(m.data.rigid_body2) => [0.0, a as f64, 1.0, 0.0],
                (None, Some(b)) if !moving(m.data.rigid_body1) => [1.0, 0.0, 0.0, b as f64],
                _ => continue,
            };
            // (the point: the first ball's side toward the second)
            let (bx, by, s) = match ia {
                Some(_) => { let c = at(m.data.rigid_body1).unwrap_or_default(); (c.0, c.1, 1.0) }
                None => { let c = at(m.data.rigid_body2).unwrap_or_default(); (c.0, c.1, -1.0) }
            };
            let pts = m.points.len().max(1) as f64;
            o.extend_from_slice(&[row[0], row[1], row[2], row[3], nx, ny, pts, bx + nx * s * rad, by + ny * s * rad, 0.0, 0.0, 0.0, 0.0, 0.0]);
        }
    }
    /// the Jump 3D rule in the predictor's room (as a private room with `jump3d` 1 has it); the page calls it once
    pub fn jump3d(&mut self, on: bool) {
        let r = &mut self.room;
        r.is_private = true;
        if !r.settings["rules"].is_object() {
            r.settings["rules"] = serde_json::json!({});
        }
        r.settings["rules"]["jump3d"] = serde_json::json!(if on { 1 } else { 0 });
    }
    pub(crate) fn j3_rewind(&mut self, tick: u32) {
        let r = &mut self.room;
        let k = &mut r.pred.as_mut().unwrap().j3;
        k.rew = false;
        let Some(last) = k.last else { return };
        if tick == last.wrapping_add(1) {
            return;
        }
        while k.hist.back().is_some_and(|x| x.0 >= tick) {
            k.hist.pop_back();
        }
        // (a rewind past the oldest kept tick (a page that began at the row's tick): nothing to load; j3_fix reads the
        // rule as a fresh page's, the one the page had when the correction came)
        let Some((_, e, balls)) = k.hist.back().cloned() else {
            k.lost = true;
            return;
        };
        k.rew = true;
        match (e, r.eng.as_mut()) {
            (Some(s), Some(eng)) => eng.load(&s),
            (Some(s), None) => {
                let mut eng = r.j3_engine();
                eng.load(&s);
                r.eng = Some(Box::new(eng));
            }
            // (a tick before the engine was made: no engine, every ball on the floor as it was then; the page's
            // corrections (j3_fix) put each where the server had it)
            (None, _) => {
                if r.eng.take().is_some() {
                    let hs: Vec<i32> = r.players.iter().map(|p| p.h).filter(|&h| h >= 0 && (h as usize) < r.sim.bodies.len()).collect();
                    for h in hs {
                        let b = &mut r.sim.bodies[h as usize];
                        if !b.air3d {
                            continue;
                        }
                        b.air3d = false;
                        let (x, y, a, vx, vy, w, active) = (b.px, b.py, b.angle, b.vx, b.vy, b.w, b.active);
                        if active {
                            unsafe {
                                crate::tb2::tb_body_set_transform(h, x as f32, y as f32, a as f32);
                                if !crate::engine::floor_enabled(h) {
                                    crate::tb2::tb_body_enable(h, 1);
                                }
                                crate::tb2::tb_body_set_velocity(h, vx as f32, vy as f32);
                                crate::tb2::tb_body_set_angular_velocity(h, w as f32);
                            }
                        }
                        r.air_land(h);
                    }
                }
            }
        }
        for (h, air3d, on, z) in balls {
            if h < 0 || h as usize >= r.sim.bodies.len() {
                continue;
            }
            r.sim.bodies[h as usize].air3d = air3d;
            if crate::engine::floor_enabled(h) != on {
                unsafe { crate::tb2::tb_body_enable(h, on as i32) };
            }
            if let Some(g) = r.sim.ground.as_mut() {
                match z {
                    Some(a) => {
                        g.air.insert(h, a);
                    }
                    None => {
                        g.air.remove(&h);
                    }
                }
            }
        }
    }
    /// Pred::set of a ball in the engine's air: a correction from the server, not a teleport (Sim::moved3d would
    /// release it); kept for j3_fix
    pub(crate) fn j3_set(&mut self, h: i32, was_air: bool) {
        let r = &mut self.room;
        let on = r.jump3d_on();
        r.pred.as_mut().unwrap().j3.told.get_or_insert(on);
        r.sim.moved3d.retain(|&x| x != h);
        let live = r.eng.is_some();
        let a = r.sim.ground.as_ref().map(|g| g.air_of(h)).unwrap_or_default();
        let k = &mut r.pred.as_mut().unwrap().j3;
        if was_air && !k.fix.contains(&h) {
            k.fix.push(h);
        }
        if live && !k.seen.iter().any(|x| x.0 == h) {
            k.seen.push((h, a));
        }
        // (a Rapier 3D room: a ball the page has on the floor is in the world where the server's word puts it, as the
        // server's is from its join: Room::j3_place)
        r.j3_place(h);
    }
    /// Pred::air while the engine is made or the rule is on (a page that has not stepped since it joined): the height
    /// row, kept for j3_fix
    pub(crate) fn j3_air_row(&mut self, h: i32, a: super::air::Air, was: super::air::Air) {
        let r = &mut self.room;
        let on = r.jump3d_on();
        r.pred.as_mut().unwrap().j3.told.get_or_insert(on);
        if r.eng.is_none() && !on {
            return;
        }
        let k = &mut r.pred.as_mut().unwrap().j3;
        k.fixz.retain(|x| x.0 != h);
        k.fixz.push((h, a));
        if !k.was.iter().any(|x| x.0 == h) {
            k.was.push((h, was));
        }
    }
    /// Pred::air_aj while the engine is made or the rule is on: the air jumps the server says the ball's flight has
    /// used (j3aj), kept for j3_fix with the height row
    pub(crate) fn j3_air_aj(&mut self, h: i32, aj: u8) {
        let r = &mut self.room;
        if r.eng.is_none() && !r.jump3d_on() {
            return;
        }
        let k = &mut r.pred.as_mut().unwrap().j3;
        k.fixaj.retain(|x| x.0 != h);
        k.fixaj.push((h, aj));
    }
    /// after j3_rewind: the page's corrections win, and the server's height row says who flies the ball. In the air
    /// (a bottom over 0: Room::space_tick sends a hair over 0 at least for every ball the engine flies) with the rule
    /// on: the 3D engine flies it from the server's place, speeds, spin, height and climb (Engine::put when the page
    /// flies it too, else Engine::enter, the engine made first if the page has none yet); never today's hop, which
    /// space_tick would give a ball with a height and no Space body. On the floor (a bottom of 0) while the page flies
    /// it: back on the floor at the server's place, speed and spin at once (Engine::drop_to_floor). With no height row
    /// sent the page's own height stands: one in the engine's air takes the server's place, speed and spin there; one
    /// on the floor takes them on its floor body (Pred::set skipped its velocity while it was marked in the air)
    pub(crate) fn j3_fix(&mut self) {
        let r = &mut self.room;
        let k = &mut r.pred.as_mut().unwrap().j3;
        let (fix, fixz, seen) = (std::mem::take(&mut k.fix), std::mem::take(&mut k.fixz), std::mem::take(&mut k.seen));
        let fixaj = std::mem::take(&mut k.fixaj);
        let fresh = k.last.is_none() || std::mem::take(&mut k.lost);
        let (was, rew, told) = (std::mem::take(&mut k.was), k.rew, k.told.take());
        let played = if fresh { told.unwrap_or_else(|| r.jump3d_on()) } else { r.eng.as_ref().is_some_and(|e| e.rule) };
        let mut hs = fix.clone();
        hs.extend(fixz.iter().map(|x| x.0).filter(|h| !fix.contains(h)));
        hs.extend(seen.iter().map(|x| x.0).filter(|h| !fix.contains(h) && !fixz.iter().any(|x| x.0 == *h)));
        for h in hs {
            if h < 0 || h as usize >= r.sim.bodies.len() {
                continue;
            }
            let b = r.sim.bodies[h as usize].clone();
            let flying = b.air3d && r.eng.as_ref().is_some_and(|e| e.airborne(h).is_some());
            let then = if rew { None } else { was.iter().find(|x| x.0 == h).map(|x| x.1) };
            let hop = !flying && then.or_else(|| r.sim.ground.as_ref().map(|g| g.air_of(h))).is_some_and(|a| a.z > 0.0);
            let rule = played && !hop && r.sim.ground.as_ref().is_some_and(|g| !g.real() && !g.shell);
            // (the row sent, else with the engine's rule the page's newest, which the page did not send because the
            // server's equals it)
            let z = fixz.iter().find(|x| x.0 == h).map(|x| x.1).or_else(|| seen.iter().find(|x| x.0 == h).filter(|_| flying || rule).map(|x| x.1));
            if let (Some(a), Some(g)) = (z, r.sim.ground.as_mut()) {
                g.air.insert(h, a);
            }
            let up = z.map(|a| a.z > 0.0);
            // (the server's word on the flight's air jump, j3aj; none: the page's own or the energy guess)
            let aj = fixaj.iter().find(|x| x.0 == h).map(|x| x.1);
            // (a ball the page switched off (a pop it heard of) and the server has back: the rewind gave back its
            // floor body as off; on again where the server has it)
            if b.active && !flying && up != Some(true) && r.eng.is_some() && seen.iter().any(|x| x.0 == h) && !crate::engine::floor_enabled(h) {
                unsafe {
                    crate::tb2::tb_body_set_transform(h, b.px as f32, b.py as f32, b.angle as f32);
                    crate::tb2::tb_body_enable(h, 1);
                    crate::tb2::tb_body_set_velocity(h, b.vx as f32, b.vy as f32);
                    crate::tb2::tb_body_set_angular_velocity(h, b.w as f32);
                }
            }
            if up == Some(true) && b.active && (flying || rule) {
                let a = z.unwrap();
                if r.eng.is_none() {
                    let mut e = r.j3_engine();
                    e.rule_now(true);
                    r.eng = Some(Box::new(e));
                }
                let ids: Vec<(i32, u8)> = r.players.iter().filter(|p| p.h >= 0).map(|p| (p.h, p.id)).collect();
                r.eng.as_mut().unwrap().ids = ids;
                r.eng.as_mut().unwrap().enter(h, b.px as f32, b.py as f32, b.angle as f32, b.vx as f32, b.vy as f32, b.w as f32, a.z, a.vz, aj);
                r.sim.bodies[h as usize].air3d = true;
                // (the server's engine flight keeps the ball's own collision filter (space_tick marks the row up, its
                // floor body is off): Pred::air set the air's for the row's up; given back as the ball's own)
                if let Some(p) = r.players.iter().find(|p| p.h == h) {
                    let (shape, cat, mask, group) = (p.shape, p.cat, p.mask, p.group);
                    for s in r.sim.ball_shapes(h, shape) {
                        unsafe { crate::tb2::tb_shape_set_filter(s, cat, mask, group) };
                    }
                }
            } else if up == Some(false) && flying {
                r.eng.as_mut().unwrap().drop_to_floor(h);
                r.sim.bodies[h as usize].air3d = false;
                if b.active {
                    unsafe {
                        crate::tb2::tb_body_set_transform(h, b.px as f32, b.py as f32, b.angle as f32);
                        crate::tb2::tb_body_enable(h, 1);
                        crate::tb2::tb_body_set_velocity(h, b.vx as f32, b.vy as f32);
                        crate::tb2::tb_body_set_angular_velocity(h, b.w as f32);
                    }
                }
            } else if flying {
                r.eng.as_mut().unwrap().put(h, b.px as f32, b.py as f32, b.vx as f32, b.vy as f32, b.w as f32, None, aj);
            } else if fix.contains(&h) && b.active && crate::engine::floor_enabled(h) {
                unsafe { crate::tb2::tb_body_set_velocity(h, b.vx as f32, b.vy as f32) };
            }
        }
    }
    pub(crate) fn j3_keep(&mut self, tick: u32) {
        let r = &mut self.room;
        let e = r.eng.as_ref().map(|e| e.save());
        let g = r.sim.ground.as_ref();
        // (before the engine is made: a mark only, no engine and nobody in its air, so a rewind to it drops a later one)
        let balls = if e.is_none() { vec![] } else { r.players.iter().filter(|p| p.h >= 0).map(|p| (p.h, r.sim.bodies[p.h as usize].air3d, crate::engine::floor_enabled(p.h), g.and_then(|g| g.air.get(&p.h).copied()))).collect() };
        let k = &mut r.pred.as_mut().unwrap().j3;
        k.last = Some(tick);
        while k.hist.back().is_some_and(|x| x.0 >= tick) {
            k.hist.pop_back();
        }
        k.hist.push_back((tick, e, balls));
        while k.hist.len() > HIST {
            k.hist.pop_front();
        }
    }
}
