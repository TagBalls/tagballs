//! Props on the page's predictor (tsoff-6b; predict.rs is the predictor itself): contraptions (contraptions.rs) and
//! the ball pit (pit.rs). Nothing a server plays reads this file (Room.pred is None there).
//!
//! The predictor's room makes the map's props as any room does (Room::from_map: the same bodies in the same order as
//! physics.ts createWorld makes them on the page), and its step plays them as the room's does (ct_before, the world's
//! step, ct_after, pit_before, pit_after), but what only the authority decides, which the page hears of instead: a wired
//! motor's clock from its button (ctmotor.rs motors_before), a button's dropper or launcher (no button is ever pressed
//! here: no touches run), a pit ball out of its pit sent home (pit.rs pit_after). The page's world keeps every prop's
//! body as a mirror, as it keeps the balls': what the page sets on one (a snapshot's props block: contraptions.ts
//! ctTakeBlock and ctResetToHeard; a bomb's push) goes in before the next step where it differs from the predictor's
//! last word, body by body, and after each step every body the step changed comes back (game/rustPredictProps.ts).
//!
//! The bodies, in the page's order (`prop_bodies`): each contraption's own body, then its planks (a bridge), then its
//! cannonballs (a launcher), by contraption index; then the pit's balls. A body's row is PROP_ROW numbers: enabled,
//! x, y, angle, vx, vy, spin, its gravity scale as the facade keeps it (1 unless set), and for a cannonball the tick
//! it was fired (0: not out). A contraption's row is LIVE_ROW numbers: glass's regrow tick, a wired motor's clock
//! (rate, t0, m0; rate NaN: none), an anvil dropper's phase and the tick it dropped, its floor.

pub const PROP_ROW: usize = 9;
pub const LIVE_ROW: usize = 7;

/// what the page was last told of the props, or told us (Pred.props)
#[derive(Default)]
pub struct PredProps {
    /// each body's row as last sent either way, and each contraption's
    bodies: Vec<[f64; PROP_ROW]>,
    lives: Vec<[f64; LIVE_ROW]>,
}

fn same(a: &[f64], b: &[f64]) -> bool {
    a.iter().zip(b).all(|(x, y)| x.to_bits() == y.to_bits() || x == y)
}

impl super::predict::Pred {
    /// every prop body in the page's order: the body, and for a cannonball its launcher and number
    fn prop_bodies(&self) -> Vec<(i32, Option<(usize, usize)>)> {
        let mut o = vec![];
        if let Some(cw) = self.room.ct.as_ref() {
            for lv in &cw.list {
                if lv.body >= 0 {
                    o.push((lv.body, None));
                }
                o.extend(lv.planks.iter().map(|&h| (h, None)));
                o.extend(lv.shots.iter().enumerate().map(|(k, &h)| (h, Some((lv.i, k)))));
            }
        }
        if let Some(pw) = self.room.pit.as_ref() {
            o.extend(pw.balls.iter().map(|&h| (h, None)));
        }
        o
    }
    fn prop_row(&self, h: i32, shot: Option<(usize, usize)>) -> [f64; PROP_ROW] {
        let b = self.room.sim.body(h);
        let g = self.room.ct.as_ref().map_or(1.0, |cw| cw.gscale_of(h));
        let at = shot.map_or(0.0, |(li, k)| self.room.ct.as_ref().unwrap().list[li].shot_at[k] as f64);
        [b.active as u8 as f64, b.px, b.py, b.angle, b.vx, b.vy, b.w, g, at]
    }
    fn live_row(lv: &super::contraptions::CtLive) -> [f64; LIVE_ROW] {
        let (rate, t0, m0) = lv.clock.map_or((f64::NAN, 0.0, 0.0), |k| (k.rate, k.t0, k.m0));
        [lv.until as f64, rate, t0, m0, lv.drop.0 as f64, lv.drop.1 as f64, lv.l as f64]
    }
    /// how many prop bodies and contraptions the predictor's world has (the page checks its own counts against them)
    pub fn props_count(&mut self) -> (usize, usize) {
        let bodies = self.prop_bodies();
        let rows: Vec<[f64; PROP_ROW]> = bodies.iter().map(|&(h, s)| self.prop_row(h, s)).collect();
        let lives: Vec<[f64; LIVE_ROW]> = self.room.ct.as_ref().map_or(vec![], |cw| cw.list.iter().map(Self::live_row).collect());
        let n = (rows.len(), lives.len());
        self.props = PredProps { bodies: rows, lives };
        n
    }
    /// every row as the world has it now (the page's first read, and a test's): the bodies' rows, then the contraptions'
    pub fn props_all(&self) -> Vec<f64> {
        let mut o = Vec::with_capacity(self.props.bodies.len() * PROP_ROW + self.props.lives.len() * LIVE_ROW);
        for r in &self.props.bodies {
            o.extend_from_slice(r);
        }
        for r in &self.props.lives {
            o.extend_from_slice(r);
        }
        o
    }
    /// bodies as the page's world has them now, where they differ from the last word: the body's number, then its row,
    /// each. The facade's calls in a lazy world's order (b2/world.ts lazyFlush): enabled first if it is now, its place,
    /// speed and spin, its gravity scale, then disabled if it is now; each a no-op where nothing changed
    pub fn props_set(&mut self, list: &[f64]) {
        let bodies = self.prop_bodies();
        for r in list.chunks_exact(1 + PROP_ROW) {
            let i = r[0] as usize;
            let Some(&(h, shot)) = bodies.get(i) else { continue };
            let v = &r[1..];
            let on = v[0] != 0.0;
            let room = &mut self.room;
            if on {
                room.sim.set_active(h, true);
            }
            room.sim.set_transform(h, v[1], v[2], v[3]);
            room.sim.set_velocity(h, v[4], v[5]);
            room.sim.set_angular_velocity(h, v[6]);
            if room.ct.as_ref().is_some_and(|cw| cw.gscale_of(h) != v[7]) {
                room.ct_set_gscale(h, v[7]);
            }
            if !on {
                room.sim.set_active(h, false);
            }
            if let Some((li, k)) = shot {
                room.ct.as_mut().unwrap().list[li].shot_at[k] = v[8] as i64;
            }
            self.props.bodies[i].copy_from_slice(v);
        }
    }
    /// contraptions' own state as the page has it, where it differs: the contraption's index, then its row, each
    pub fn props_live(&mut self, list: &[f64]) {
        let room = &mut self.room;
        let Some(cw) = room.ct.as_mut() else { return };
        for r in list.chunks_exact(1 + LIVE_ROW) {
            let i = r[0] as usize;
            let Some(lv) = cw.list.get_mut(i) else { continue };
            let v = &r[1..];
            lv.until = v[0] as i64;
            if lv.clock.is_some() && !v[1].is_nan() {
                lv.clock = Some(super::contraptions::ctmotor::Clock { rate: v[1], t0: v[2], m0: v[3] });
            }
            lv.drop = (v[4] as u8, v[5] as i64);
            let l = v[6] as u8;
            if l != lv.l {
                // (its floor: the prop's and the pre-solve's book of each dynamic body's, as ctlayers.rs crate_floors
                // keeps both; ctFloorOf reads the one number on the page)
                lv.l = l;
                if let Some(fl) = room.sim.floors.as_mut() {
                    for h in std::iter::once(lv.body).chain(lv.planks.iter().copied()).chain(lv.shots.iter().copied()) {
                        if h >= 0 && fl.props.contains_key(&h) {
                            fl.props.insert(h, l);
                        }
                    }
                }
            }
            self.props.lives[i].copy_from_slice(v);
        }
    }
    /// after a step: the bodies the step changed (the count, then the body's number and its row, each), then the
    /// contraptions it changed (the count, then the index and its row, each)
    pub fn props_rows(&mut self) -> Vec<f64> {
        let bodies = self.prop_bodies();
        let mut o = vec![0.0];
        for (i, &(h, s)) in bodies.iter().enumerate() {
            let r = self.prop_row(h, s);
            if !same(&r, &self.props.bodies[i]) {
                o.push(i as f64);
                o.extend_from_slice(&r);
                o[0] += 1.0;
                self.props.bodies[i] = r;
            }
        }
        let at = o.len();
        o.push(0.0);
        if let Some(cw) = self.room.ct.as_ref() {
            for (i, lv) in cw.list.iter().enumerate() {
                let r = Self::live_row(lv);
                if !same(&r, &self.props.lives[i]) {
                    o.push(i as f64);
                    o.extend_from_slice(&r);
                    o[at] += 1.0;
                    self.props.lives[i] = r;
                }
            }
        }
        o
    }
    /// a ball's hook as the page has it (physics.ts Hook.ct, lx, ly: setHooks from the game state): on a crate (its
    /// contraption index and the point in its frame), or on none (`ct` under 0). After the ball's own hook went in
    pub fn hook_ct(&mut self, id: u8, ct: i32, lx: f64, ly: f64) {
        let Some(k) = self.room.players.iter().position(|p| p.id == id) else { return };
        self.room.ct_hook_told(k, (ct >= 0).then_some((ct as usize, lx, ly)));
    }
    /// after a step: the hooks on crates (ball id, contraption index, the point in its frame, each)
    pub fn hooks_ct(&self) -> Vec<f64> {
        let mut o = vec![];
        for k in 0..self.room.players.len() {
            if let Some((ci, lx, ly)) = self.room.ct_hook_of(k) {
                o.extend_from_slice(&[self.room.players[k].id as f64, ci as f64, lx, ly]);
            }
        }
        o
    }
    /// (Builder run, buildpieces.rs) a `build` event the page heard: `piece` makes the body as the room made it, `joint`
    /// its weld, `gone` destroys it, `run` clears every piece; `unstick` (the page's list of unstuck balls) goes to the
    /// pre-solve. Anything else changes nothing
    pub fn builder_event(&mut self, ev: &serde_json::Value) {
        let n = |k: &str| ev[k].as_f64().unwrap_or(0.0);
        let room = &mut self.room;
        if room.bp().is_none() {
            return;
        }
        match ev["e"].as_str() {
            Some("piece") => {
                let slot = n("s") as u8;
                if room.bp().is_some_and(|p| p.list.iter().any(|q| q.slot == slot)) {
                    room.bp_destroy(slot);
                }
                room.bp_make(slot, n("kind") as u8, n("x"), n("y"), n("a"), n("st") != 0.0, n("by") as u8);
            }
            Some("joint") => {
                room.bp_weld(n("a") as u8, n("b") as u8, n("x"), n("y"));
            }
            Some("gone") => {
                room.bp_destroy(n("s") as u8);
            }
            Some("run") => room.bp_clear(),
            _ => {}
        }
    }
    /// (Builder run) every piece as the predictor's world has it now, for the page to draw: slot, kind, static (1 or 0),
    /// x, y, angle, each
    pub fn builder_pieces(&self) -> Vec<f64> {
        let Some(p) = self.room.bp() else { return vec![] };
        let mut o = Vec::with_capacity(p.list.len() * 6);
        for q in &p.list {
            let b = self.room.sim.body(q.h);
            o.extend_from_slice(&[q.slot as f64, q.kind as f64, q.stat as u8 as f64, b.px, b.py, b.angle]);
        }
        o
    }
    /// (Builder run) the balls passing through every piece now: the ids the state's `u` lists
    pub fn builder_unstick(&mut self, ids: &[u8]) {
        let hs: Vec<i32> = ids.iter().filter_map(|id| self.room.players.iter().find(|p| p.id == *id)).map(|p| p.h).filter(|&h| h >= 0).collect();
        if let Some(pp) = self.room.sim.piece_pass.as_mut() {
            pp.balls = hs;
        }
    }
}
