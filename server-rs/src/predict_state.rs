//! The predictor's world state beyond the players' balls (W9 of the one engine; predict.rs calls these): the bodies and
//! states the page's world has that the room keeps in its own books. Nothing a server plays reads this file: only a
//! predictor's room (Room.pred) gets here.
//!
//! Mars balls (mars.rs): the page makes each one when a snapshot first lists it (client.ts ensureBall: physics.ts
//! createPuck at 0, 0 with PHYS's puck numbers, then disabled), in the order it hears of it among the balls, while a
//! room makes its own at its start spots when the map loads. So the predictor's room makes none at the load (base
//! predMars false) and makes each one the page's way, as the page does; a snapshot then sets it as any ball. The room's step moves it as its own
//! (Room.mars), with nobody's keys.
//!
//! Timed doors and button walls (doors.rs, bwalls.rs): a door's body follows the clock in the room's own step, as the
//! page's world's setDoors does; a predictor's room pops nobody on a shutting door (the page guesses its pops). A button
//! wall follows its feature's state, which only the room's touches change: the page gives the states it has (its
//! snapshot's and events' feats, bindFeatures; none yet: the wall's first state) for the button walls' features.
//!
//! The hazards pack (traps.rs): moving walls and floors and crushers take their poses, and crumbling floors their
//! stages, from their features' states, which only the room's touches and buttons change: the page gives the states it
//! has for them (trapWorld.ts bindTrapState: the server's latest word with your own ball's footsteps on top; none yet:
//! the state a game starts them in, trapFeatInit).
use super::*;

impl super::predict::Pred {
    /// Box2D's whole simulation state of the predictor's world as bytes (tb2 tb_world_snapshot: bodies, contacts with
    /// their warm-start impulses, joints), between steps: tests compare it with the page's own world's (rs-pred-test
    /// WORLD=1)
    pub fn world_snapshot(&self) -> Vec<u8> {
        let w = self.room.sim.w;
        let n = unsafe { crate::tb2::tb_world_snapshot(w, std::ptr::null_mut(), 0) };
        let mut v = vec![0u8; n.max(0) as usize];
        if n > 0 {
            unsafe { crate::tb2::tb_world_snapshot(w, v.as_mut_ptr(), n) };
        }
        v
    }
    /// (open) no mars balls yet: the predictor's room makes none at the map's load (Pred::open's base predMars false; one
    /// made and destroyed would leave its Box2D body id to the next body, the page's world never had it), the page makes
    /// its own as it hears of them
    pub(crate) fn state_open(&mut self) {
        debug_assert!(self.room.mars.is_empty());
        self.mars_ids.clear();
    }
    /// a mars ball the page made (physics.ts createPuck at 0, 0 with these numbers, then disabled): the facade's calls in
    /// mars.rs's order, its body and shape in the sim's books, and in the room's mars balls at its place in the page's
    /// order (Room.mars by id: MARS_ID0 + its index)
    #[allow(clippy::too_many_arguments)]
    pub fn mars_ball(&mut self, id: u8, r: f64, density: f64, fr: f64, rest: f64, d: f64, ad: f64) {
        if self.mars_ids.contains(&id) {
            return;
        }
        let room = &mut self.room;
        let w = room.sim.w;
        let mass = density * std::f64::consts::PI * r * r;
        let inertia = mass * (0.5 * r * r + 0.0);
        let (h, sh) = unsafe {
            let h = crate::tb2::tb_body_create(w, 2, 0.0, 0.0, 0.0, d as f32, ad as f32, 1.0, 0);
            crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
            crate::tb2::tb_def(density as f32, fr as f32, rest as f32, 8, 65535, 0, 18);
            let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, r as f32);
            crate::tb2::tb_shape_set_fast(sh, 1);
            crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
            (h, sh)
        };
        room.sim.add_puck(h, sh, d, fr, rest, r);
        room.sim.set_active(h, false);
        // (Room.mars in id order: a snapshot writes MARS_ID0 + the index)
        let at = self.mars_ids.iter().filter(|&&x| x < id).count();
        room.mars.insert(at, crate::mars::Mars { h, x: 0.0, y: 0.0, mass });
        self.mars_ids.insert(at, id);
    }
    /// a mars ball's body, by its id
    pub(crate) fn mars_h(&self, id: u8) -> Option<i32> {
        self.mars_ids.iter().position(|&x| x == id).map(|k| self.room.mars[k].h)
    }
    /// the mars ball whose body this is, by id
    pub(crate) fn mars_of(&self, h: i32) -> Option<u8> {
        self.room.mars.iter().position(|m| m.h == h).map(|k| self.mars_ids[k])
    }
    /// a mars ball gone from the snapshot (reconcile: world.destroyBody)
    pub(crate) fn mars_remove(&mut self, id: u8) -> bool {
        let Some(k) = self.mars_ids.iter().position(|&x| x == id) else { return false };
        let h = self.room.mars[k].h;
        let sh = self.room.sim.shapes.iter_h().find(|(_, s)| s.as_ref().is_some_and(|s| s.body == h)).map(|x| x.0).map_or(-1, |s| s as i32);
        self.room.sim.destroy_ball(h, sh);
        self.room.mars.remove(k);
        self.mars_ids.remove(k);
        true
    }
    /// the mars balls' rows after the players' (predict.rs ROW: no power, no touch speeds)
    pub(crate) fn mars_rows(&mut self) {
        for (k, &id) in self.mars_ids.iter().enumerate() {
            let b = self.room.sim.body(self.room.mars[k].h);
            self.out.extend_from_slice(&[id as f64, if b.active { 1.0 } else { 0.0 }, b.px, b.py, b.angle, b.vx, b.vy, b.w]);
            self.out.extend_from_slice(&[0.0; super::predict::ROW - 8]);
        }
    }
    /// the features of the button walls, in the room's order (the page sends their states in it: bwall_states)
    pub fn bwall_feats(&self) -> Vec<u8> {
        self.room.bwalls.iter().flat_map(|w| (w.fi as u32).to_le_bytes()).collect()
    }
    /// each button wall's feature state as the page has it, in bwall_feats' order (-1: none yet, its first state)
    pub fn bwall_states(&mut self, list: &[f64]) {
        let r = &mut self.room;
        for (k, &s) in list.iter().enumerate() {
            let Some(w) = r.bwalls.get(k) else { break };
            let fi = w.fi;
            r.feats[fi].s = if s < 0.0 { w.shut_first as u32 } else { s as u32 };
        }
    }
    /// the hazards' features (crumbling floors, lasers, traps, tracks, spike switches), in feature order
    pub fn hazard_feats(&self) -> Vec<u8> {
        (0..self.room.feats.len()).filter(|&i| self.room.feats[i].kind.hazard()).flat_map(|i| (i as u32).to_le_bytes()).collect()
    }
    /// each hazard feature's state as the page has it, in hazard_feats' order: s, u each (s -1: none yet, trapFeatInit's)
    pub fn hazard_states(&mut self, list: &[f64]) {
        let ids: Vec<usize> = (0..self.room.feats.len()).filter(|&i| self.room.feats[i].kind.hazard()).collect();
        for (k, su) in list.chunks_exact(2).enumerate() {
            let Some(&fi) = ids.get(k) else { break };
            let (s, u) = if su[0] < 0.0 { self.room.trap_feat_init(fi) } else { (su[0] as u32, su[1] as u32) };
            self.room.feats[fi].s = s;
            self.room.feats[fi].u = u;
        }
    }
}
