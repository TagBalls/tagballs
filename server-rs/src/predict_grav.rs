//! The page's predictor on gravity maps (W9v; room-wasm `pred_grav*`, `pred_jump*`): side-view maps, where the room's
//! own input plays the jumps (gravity.rs grav_input: the ground jump and its landings, the air jump, wall jumps and their
//! jumps back, Nimble and Box movement, gravity zones and flips, swimming, the gravity powerups). What the page's world
//! has besides the bodies:
//! - each ball's gravity powers (physics.ts BallPower gp, jet, pounding: syncPower's from the snapshot's gp word), told
//!   where the page changed them (`grav`) and read back after each step (`grav_rows`);
//! - your own ball's JumpState (client.ts this.jump: set from jumpHist at each reconcile), both ways each step (`jump`,
//!   the row's last 24 numbers);
//! - the first replayed step's footing (applyInput's groundHint: whether your ball stood on something after the step
//!   before, as the page saw it then; the world's contacts are from a later step by then): `ground_hint`, read by
//!   is_grounded and wall_side_of for that ball through that step's inputs;
//! - after each step each ball's footing both ways up and the side of a wall it touches (the page's groundHist and its
//!   rolling sound, client.ts touchingNow), and the gravity powerups' moments (physics.ts gpDone: `grav_fx`).
//! Other balls: the TypeScript predictor steps them with no JumpState (applyInput's jumpState undefined: none of the
//! jump rules run, so in prediction another ball never jumps, wall-kicks, jumps out of water or starts a pound; what the
//! snapshot says of it does play: a pound under way, a Jet Burst, Glide, the wall slide). `others_jump` false is that
//! (gravity.rs asks pred_no_jump); true runs the room's jump rules for every ball, as a server does, each other ball's
//! JumpState kept by tick and put back at a reconcile (`jump_rewind`), as the page keeps yours. README W9v has the
//! measurement that chose between them. Nothing a server plays reads this file: Room.pred is never set on a server.
use super::super::gravity::JumpState;
use super::super::*;
use super::Pred;
use std::collections::VecDeque;

/// a ball's gravity row (`grav_rows`, on a gravity map): id, gp, jet, pounding, on something that isn't a ball with
/// gravity down (1/0) and up, the side of a wall it touches (-1, 0, 1), the balls it stands on with gravity down and
/// up (a bit each, by the rows' order: the page's guesses may take one of them out after the step, and the page's
/// world would have dropped that touch), then its JumpState (JUMP numbers, `jump`'s order)
pub const GRAV_ROW: usize = 9 + JUMP;
/// a JumpState's numbers: cooldown, air, up, rising, gripping, coyote, buf, tri, dn, ws, wt, bw, bt, bl, rw, rt, rl, rd,
/// rk, rs, coy, jb, lw, af, gn, an (grav-jumps; a page before it sends the first 25, an read as 0)
pub const JUMP: usize = 26;
/// how many ticks of other balls' jump states are kept for a reconcile (others_jump)
const HIST: usize = 96;

/// the predictor's room's gravity notes (PredRoom.grav)
#[derive(Default)]
pub struct PredGrav {
    /// the page's own ball, once it gave its JumpState
    pub you: Option<u8>,
    /// other balls run the jump rules too (as a server); false: only yours (the TypeScript predictor's way)
    pub others_jump: bool,
    /// others_jump: at a reconcile each other ball's up and down as held are the keys the snapshot says it holds (the
    /// room's own after that tick), so the first replayed step sees no fresh press the snapshot didn't have
    others_keys: bool,
    rewound: bool,
    /// the next step's footing for a ball's input: its body, on the ground with gravity down, up, a wall's side
    pub hint: Option<(i32, bool, bool, f64)>,
    /// the step's gravity moments (gpDone): id, what (0 air, 1 wall, 2 jet, 3 pound), x, y each
    fx: Vec<f64>,
    rows: Vec<f64>,
    /// others_jump: every other ball's JumpState after each step, by the step's tick, oldest first
    hist: VecDeque<(u32, Vec<(u8, JumpState)>)>,
    /// the tick the step under way plays
    now: u32,
    /// your own ball's contacts after each step, by the step's tick, oldest first (its body, the list as contacts_of
    /// gives it): the first replayed step's input reads the tick before's from here (`pred_contacts`), where the world's
    /// own are from a later step
    touch: VecDeque<(u32, i32, Touches)>,
}
/// a body's contacts (gravity.rs contacts_of)
type Touches = Vec<(i32, bool, crate::sim::Contact)>;

#[cfg(test)]
thread_local! {
    /// the tests' control: the kept contacts not read (the first replayed step reads the world's own, as before)
    pub static NO_TOUCH: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    /// the tests' control (predict_land.rs): a footing and kept contacts with a ball no longer in the world read as
    /// they were kept (as before pred-land-bounce)
    pub static NO_GONE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// a body's footing after the step (physics.ts isGrounded both ways up, what holds it told apart: a ball, by its place
/// in `order`, or anything else) and the side of a wall it touches
fn footing_of(r: &Room, h: i32, order: &[u8]) -> (bool, bool, u64, u64, f64) {
    let (mut down, mut up, mut down_b, mut up_b, mut side) = (false, false, 0u64, 0u64, 0.0);
    if r.sim.body(h).active {
        for (o, a, c) in r.contacts_of(h) {
            if !c.touching || !c.enabled || c.count == 0 {
                continue;
            }
            let ny = if a { c.ny } else { -c.ny };
            if ny.abs() <= 0.55 {
                continue;
            }
            let ball = r.sim.shapes.get(o as usize).and_then(|s| s.as_ref()).filter(|s| s.kind == Kind::Ball).and_then(|s| order.iter().position(|&id| id == s.ball_id)).filter(|&k| k < 52);
            match (ball, ny > 0.0) {
                (Some(k), true) => down_b |= 1 << k,
                (Some(k), false) => up_b |= 1 << k,
                (None, true) => down = true,
                (None, false) => up = true,
            }
        }
        side = r.wall_side_of(h);
    }
    (down, up, down_b, up_b, side)
}
fn jump_out(j: &JumpState, o: &mut Vec<f64>) {
    let b = |v: bool| v as u8 as f64;
    o.extend_from_slice(&[j.cooldown as f64, b(j.air), b(j.up), b(j.rising), b(j.gripping), j.coyote as f64, j.buf as f64, j.tri as f64, b(j.dn), j.ws as f64, j.wt as f64, j.bw as f64, j.bt as f64, j.bl as f64, j.rw as f64, j.rt as f64, j.rl as f64, j.rd as f64, j.rk as f64, j.rs as f64, j.coy as f64, j.jb as f64, j.lw as f64, j.af as f64, b(j.gn), j.an as f64]);
}
fn jump_in(v: &[f64]) -> JumpState {
    let i = |k: usize| v[k] as i64;
    let b = |k: usize| v[k] != 0.0;
    JumpState { cooldown: i(0), air: b(1), up: b(2), rising: b(3), gripping: b(4), coyote: i(5), buf: i(6), tri: i(7), dn: b(8), ws: i(9), wt: i(10), bw: i(11), bt: i(12), bl: i(13), rw: i(14), rt: i(15), rl: i(16), rd: i(17), rk: i(18), rs: i(19), coy: i(20), jb: i(21), lw: i(22), af: i(23), gn: b(24), an: v.get(25).map_or(0, |a| *a as i64) }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// gravity.rs grav_input on the page's predictor: this ball steps with no JumpState (another ball than the page's
    /// own, unless others jump too); never on a server
    pub(crate) fn pred_no_jump(&self, i: usize) -> bool {
        self.pred.as_ref().map_or(false, |pr| !pr.grav.others_jump && pr.grav.you != Some(self.players[i].id))
    }
    /// gravity.rs is_grounded on the page's predictor: the page's own word for this body's footing this step, if it gave one
    pub(crate) fn pred_grounded(&self, h: i32, f: f64) -> Option<bool> {
        let (hh, down, up, _) = self.pred.as_ref()?.grav.hint?;
        if hh != h {
            return None;
        }
        // (pred-land-bounce: the page's word is from its own pass over the tick before, when a ball since popped was
        // still under yours: pred_gone_under)
        Some((if f > 0.0 { down } else { up }) && !self.pred_gone_under(h, f))
    }
    /// is this shape a ball's whose body is no longer in the page's world: a ball the snapshot says popped is disabled
    /// (Pred::set), and a world drops a disabled body's contacts at once (sim.rs set_active). Only balls: the page puts
    /// every ball back as each snapshot has it, alive or not, so a ball disabled now was gone at the snapshot's tick;
    /// nothing says that of a piece or a prop, which keep the page's word as it is
    fn pred_ball_gone(&self, o: i32) -> bool {
        self.sim.shapes.get(o as usize).and_then(|s| s.as_ref()).is_some_and(|s| s.kind == Kind::Ball && !self.sim.body(s.body).active)
    }
    /// the first replayed step, the page's word says this body stood on something after the step before: was every
    /// such footing (the kept contacts of that tick, `touch`) a ball that is no longer in the world? The page noted
    /// its footing in its own pass over that tick (groundHist), with the ball under yours still there; the snapshot it
    /// replays from now says that ball popped on that tick (your touch tagged a carrier you landed on). Read as it is,
    /// the first replayed step lands your ball on nothing: the landing's window (lw) opens and its rebound rule
    /// (gravity.rs, FEEL_STICK) stops the bounce the room played off the pop's shove, and the page's own JumpState
    /// then carries that window through the next replays, each stopping the bounce again (the feel audit's freefall
    /// Classic 80 tag-by-you: one correction of 5.6 px, then three of about 2, FEEL-CHASE-13KB A.2). None kept for
    /// that tick, or none of the kept ones a footing: the page's word as it is
    fn pred_gone_under(&self, h: i32, f: f64) -> bool {
        let g = &self.pred.as_ref().unwrap().grav;
        #[cfg(test)]
        if NO_GONE.with(|o| o.get()) {
            return false;
        }
        let Some(kept) = g.touch.iter().rev().find(|x| x.0.wrapping_add(1) == g.now && x.1 == h) else { return false };
        let mut any = false;
        for (o, a, c) in &kept.2 {
            if !(c.touching && c.enabled && c.count > 0 && (if *a { c.ny } else { -c.ny }) * f > 0.55) {
                continue;
            }
            if !self.pred_ball_gone(*o) {
                return false;
            }
            any = true;
        }
        any
    }
    /// gravity.rs wall_side_of, the same
    pub(crate) fn pred_wall_side(&self, h: i32) -> Option<f64> {
        let (hh, _, _, side) = self.pred.as_ref()?.grav.hint?;
        (hh == h).then_some(side)
    }
    pub(crate) fn pred_contacts(&self, h: i32) -> Option<Touches> {
        let g = &self.pred.as_ref()?.grav;
        let (hh, ..) = g.hint?;
        #[cfg(test)]
        if NO_TOUCH.with(|o| o.get()) {
            return None;
        }
        if hh != h {
            return None;
        }
        // (pred-land-bounce: less the ones with a ball no longer in the world, as the world itself drops them when a
        // body is disabled: a ball popped under yours is no floor, and nothing your ball still touches)
        #[cfg(test)]
        if NO_GONE.with(|o| o.get()) {
            return g.touch.iter().rev().find(|x| x.0.wrapping_add(1) == g.now && x.1 == h).map(|x| x.2.clone());
        }
        g.touch.iter().rev().find(|x| x.0.wrapping_add(1) == g.now && x.1 == h).map(|x| x.2.iter().filter(|c| !self.pred_ball_gone(c.0)).cloned().collect())
    }
    /// gravity.rs grav_events on the page's predictor: the tick's moments as they are (physics.ts gpDone, places not
    /// rounded)
    pub(crate) fn pred_gp_fx(&mut self, fx: &[(u8, &'static str, f64, f64)]) {
        if let Some(pr) = self.pred.as_mut() {
            for &(id, what, x, y) in fx {
                let k = match what { "air" => 0.0, "wall" => 1.0, "jet" => 2.0, _ => 3.0 };
                pr.grav.fx.extend_from_slice(&[id as f64, k, x, y]);
            }
        }
    }
}

impl Pred {
    /// other balls run the jump rules too, or not (the default)
    pub fn grav_mode(&mut self, others_jump: bool, others_keys: bool) {
        let g = &mut self.room.pred.as_mut().unwrap().grav;
        g.others_jump = others_jump;
        g.others_keys = others_keys;
        g.hist.clear();
    }
    /// a ball's gravity powers as the page's world has them (syncPower: the snapshot's gp word)
    pub fn grav(&mut self, id: u8, gp: u32, jet: u32, pounding: i32) {
        let Some(i) = self.idx(id) else { return };
        let g = &mut self.room.players[i].gj;
        g.gp = gp;
        g.jet = jet;
        g.pounding = pounding;
    }
    /// the page's own ball and its JumpState going into the next step (client.ts this.jump), JUMP numbers
    pub fn jump(&mut self, id: u8, v: &[f64]) {
        if v.len() < JUMP - 1 {
            return;
        }
        self.room.pred.as_mut().unwrap().grav.you = Some(id);
        if let Some(i) = self.idx(id) {
            self.room.players[i].gj.jump = jump_in(v);
        }
    }
    /// the page's word for a ball's footing in the next step's input (applyInput's groundHint), or none
    pub fn ground_hint(&mut self, id: u8, on: bool, down: bool, up: bool, side: f64) {
        let h = self.idx(id).map(|i| self.room.players[i].h);
        self.room.pred.as_mut().unwrap().grav.hint = h.filter(|_| on).map(|h| (h, down, up, side));
    }
    /// others_jump, at a reconcile: every other ball's JumpState as it was after the step of `tick` (the snapshot's own
    /// tick in the page's count); a ball with none kept gets a fresh press and no rest, as the page does with yours
    pub fn jump_rewind(&mut self, tick: u32) {
        let r = &mut self.room;
        let g = &mut r.pred.as_mut().unwrap().grav;
        if !g.others_jump {
            return;
        }
        while g.hist.back().map_or(false, |x| x.0 > tick) {
            g.hist.pop_back();
        }
        g.rewound = true;
        let at = g.hist.back().filter(|x| x.0 == tick);
        for p in r.players.iter_mut().filter(|p| Some(p.id) != g.you) {
            match at.and_then(|x| x.1.iter().find(|s| s.0 == p.id)) {
                Some(s) => p.gj.jump = s.1.clone(),
                None => p.gj.jump.cooldown = 0,
            }
        }
    }
    /// before a step (Pred::step): balls that step with no JumpState keep none
    pub(super) fn grav_before(&mut self, tick: u32) {
        let r = &mut self.room;
        r.pred.as_mut().unwrap().grav.now = tick;
        if r.grav.is_none() {
            return;
        }
        let g = &mut r.pred.as_mut().unwrap().grav;
        let (you, keys) = (g.you, g.others_keys && std::mem::take(&mut g.rewound));
        if !g.others_jump {
            for p in r.players.iter_mut().filter(|p| Some(p.id) != you) {
                p.gj.jump = JumpState::default();
            }
        } else if keys {
            for i in 0..r.players.len() {
                if Some(r.players[i].id) == you || r.players[i].h < 0 {
                    continue;
                }
                let (px, py) = { let b = r.sim.body(r.players[i].h); (b.px, b.py) };
                let f = if r.grav_scale_on(px, py, r.floor_of(i)) < 0.0 { -1.0 } else { 1.0 };
                let k = r.players[i].keys;
                let jy = ((if k & 2 != 0 { 1.0 } else { 0.0 }) - (if k & 1 != 0 { 1.0 } else { 0.0 })) * f;
                let j = &mut r.players[i].gj.jump;
                j.up = jy < 0.0;
                j.dn = jy > 0.0;
            }
        }
    }
    /// after a step: the footing's hint spent, every ball's gravity row, the others' jump states kept (others_jump)
    pub(super) fn grav_after(&mut self, tick: u32) {
        let bigs: Vec<(u8, i32)> = self.mars_ids.iter().enumerate().map(|(k, &id)| (id, self.room.mars[k].h)).chain(self.room.pred.as_ref().unwrap().egg.big.iter().map(|b| (b.id, b.h))).collect();
        let r = &mut self.room;
        let g = &mut r.pred.as_mut().unwrap().grav;
        g.hint = None;
        let mut rows = std::mem::take(&mut g.rows);
        rows.clear();
        if r.grav.is_some() {
            let order: Vec<u8> = r.players.iter().filter(|p| p.h >= 0).map(|p| p.id).collect();
            for p in r.players.iter().filter(|p| p.h >= 0) {
                let (down, up, down_b, up_b, side) = footing_of(r, p.h, &order);
                rows.extend_from_slice(&[p.id as f64, p.gj.gp as f64, p.gj.jet as f64, p.gj.pounding as f64, down as u8 as f64, up as u8 as f64, side, down_b as f64, up_b as f64]);
                jump_out(&p.gj.jump, &mut rows);
            }
            // (tsoff-6: the mars balls' and a mode's big ball's footing after the players', for the rolling sound, client.ts
            // touchingNow: the page's world has no contacts while Rust predicts, and without a row a big ball on a
            // gravity map never rolled; no gravity powers, no jump state)
            for (id, h) in bigs {
                let (down, up, down_b, up_b, side) = footing_of(r, h, &order);
                rows.extend_from_slice(&[id as f64, 0.0, 0.0, 0.0, down as u8 as f64, up as u8 as f64, side, down_b as f64, up_b as f64]);
                jump_out(&JumpState::default(), &mut rows);
            }
        }
        // (your own ball's contacts after this step, for the first replayed step of a later reconcile: pred_contacts)
        let you = r.pred.as_ref().unwrap().grav.you;
        let mine = if r.grav.is_some() { r.players.iter().find(|p| Some(p.id) == you && p.h >= 0 && r.sim.body(p.h).active).map(|p| (p.h, r.contacts_of(p.h))) } else { None };
        let g = &mut r.pred.as_mut().unwrap().grav;
        while g.touch.back().map_or(false, |x| x.0 >= tick) {
            g.touch.pop_back();
        }
        if let Some((h, c)) = mine {
            g.touch.push_back((tick, h, c));
            while g.touch.len() > HIST {
                g.touch.pop_front();
            }
        }
        g.rows = rows;
        if g.others_jump && r.grav.is_some() {
            while g.hist.back().map_or(false, |x| x.0 >= tick) {
                g.hist.pop_back();
            }
            let you = g.you;
            g.hist.push_back((tick, r.players.iter().filter(|p| Some(p.id) != you).map(|p| (p.id, p.gj.jump.clone())).collect()));
            while g.hist.len() > HIST {
                g.hist.pop_front();
            }
        }
    }
    /// the gravity rows after the last step (GRAV_ROW numbers each; none on a top-down map)
    pub fn grav_rows(&self) -> &[f64] {
        &self.room.pred.as_ref().unwrap().grav.rows
    }
    /// the last step's gravity moments (id, what, x, y each), taken
    pub fn grav_fx(&mut self) -> Vec<f64> {
        std::mem::take(&mut self.room.pred.as_mut().unwrap().grav.fx)
    }
}

#[cfg(test)]
mod tests {
    use super::super::super::softbounce::tests::{lab_map, R, WALL};
    use super::super::Pred;
    use super::{GRAV_ROW, JUMP};
    use crate::sim::{KEY_RIGHT, KEY_UP};

    const T0: u32 = 1000;
    const N: usize = 90;
    /// a ball's body to the bit, its JumpState's numbers, its footing (down, up, the wall's side)
    #[derive(Clone, PartialEq, Debug)]
    struct St {
        body: [u64; 6],
        jump: Vec<f64>,
        foot: (bool, bool, f64),
    }
    fn open(x: f64, vx: f64, vy: f64) -> Pred {
        let (map, base) = lab_map("sticky", true, false);
        let mut p = Pred::open(&map, &base);
        p.ball(1, 1);
        p.set(1, true, x, 7.5, 0.0, vx, vy, 0.0);
        // (up held from before: no fresh press, and the jump still rising)
        let mut j = [0.0; JUMP];
        j[2] = 1.0;
        j[3] = 1.0;
        p.jump(1, &j);
        p
    }
    fn at(p: &Pred) -> St {
        let b = p.room.sim.body(p.room.players[0].h);
        let r = p.grav_rows().chunks_exact(GRAV_ROW).find(|r| r[0] == 1.0).map(|r| r.to_vec()).unwrap_or(vec![0.0; GRAV_ROW]);
        // (the JumpState as it is, also before the first step, where there is no row yet)
        let mut jump = vec![];
        super::jump_out(&p.room.players[0].gj.jump, &mut jump);
        St { body: [b.px.to_bits(), b.py.to_bits(), b.angle.to_bits(), b.vx.to_bits(), b.vy.to_bits(), b.w.to_bits()], jump, foot: (r[4] != 0.0, r[5] != 0.0, r[6]) }
    }
    /// up and toward the wall; up let go for six ticks from tick 40 and pressed again (a jump off the wall)
    fn keys(k: usize) -> u32 {
        KEY_RIGHT | if (40..46).contains(&k) { 0 } else { KEY_UP }
    }
    /// stepped straight through, as a room plays it: the state before the first step and after each
    fn straight(x: f64, vx: f64, vy: f64) -> Vec<St> {
        let mut p = open(x, vx, vy);
        let mut out = vec![at(&p)];
        for k in 1..=N {
            p.keys(1, keys(k), 0);
            p.step(T0 + k as u32, 1);
            out.push(at(&p));
        }
        out
    }
    /// the page: after each tick the ball put back where it was `lag` ticks before, with its JumpState of then and the
    /// footing of then for the first replayed step (client.ts reconcile: jumpHist, groundHist), and the ticks since
    /// replayed. Against the straight run: the ticks whose replayed end has the ball gripping where the straight run
    /// has not, and the furthest the replayed end is from the straight run's place (tiles)
    fn page(x: f64, vx: f64, vy: f64, lag: usize, want: &[St]) -> (usize, f64) {
        let mut p = open(x, vx, vy);
        let (mut early, mut far) = (0, 0.0f64);
        for t in 1..=N {
            let k0 = t.saturating_sub(lag).max(1);
            let s = &want[k0 - 1];
            let v = s.body.map(f64::from_bits);
            p.set(1, true, v[0], v[1], v[2], v[3], v[4], v[5]);
            p.jump(1, &s.jump);
            p.ground_hint(1, k0 > 1, s.foot.0, s.foot.1, s.foot.2);
            for k in k0..=t {
                p.keys(1, keys(k), 0);
                p.step(T0 + k as u32, 1);
            }
            let (got, w) = (at(&p), &want[t]);
            if got.jump[4] != 0.0 && w.jump[4] == 0.0 {
                early += 1;
            }
            let d = |k: usize| f64::from_bits(got.body[k]) - f64::from_bits(w.body[k]);
            far = far.max(d(0).hypot(d(1)));
        }
        (early, far)
    }

    #[test]
    fn pred_grav_grip_replays_as_played() {
        for (x, vx, vy) in [(WALL - R - 1.5, 5.0, -4.0), (WALL - R - 0.8, 3.0, -6.0)] {
            let want = straight(x, vx, vy);
            let grips = want.iter().filter(|s| s.jump[4] != 0.0).count();
            assert!(grips > 5, "the straight run grips the wall ({grips} ticks)");
            for lag in [1, 2, 4, 6, 8] {
                let (early, far) = page(x, vx, vy, lag, &want);
                // (the control: neither the kept contacts nor predict_back.rs's put-back of the facade, as before both)
                super::NO_TOUCH.with(|o| o.set(true));
                crate::room::predict_back::NO_BACK.with(|o| o.set(true));
                let (early0, far0) = page(x, vx, vy, lag, &want);
                crate::room::predict_back::NO_BACK.with(|o| o.set(false));
                super::NO_TOUCH.with(|o| o.set(false));
                eprintln!("pred-grip from {x} lag {lag}: early grips {early} furthest {far:.5}; control {early0} {far0:.5}");
                assert!(early == 0 && far < 0.0001, "from {x} lag {lag}: the replay left the straight run: {early} early grips, {far} tiles");
                let _ = early0;
                if lag >= 2 {
                    assert!(far0 > 0.03, "from {x} lag {lag}: the control saw nothing: {far0} tiles");
                }
            }
        }
    }
    // ---- the bouncy-wall memory through replays, against a Room
    use super::super::super::predict_soft::NO_BACK;
    use super::super::super::softbounce::tests::{lab, place};
    use super::super::super::softbounce::PLANT;

    const NS: usize = 240;
    thread_local! {
        static FROM_ONE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    }
    /// everything a replay starts from and ends on: the body to the bit, the JumpState, the footing, and the bouncy-wall
    /// memory (how many contacts pressed, each last bounce's age)
    #[derive(Clone, PartialEq, Debug)]
    struct Full {
        body: [u64; 6],
        jump: Vec<f64>,
        foot: (bool, bool, f64),
        mem: (usize, Vec<u64>),
    }
    fn mem_of(s: &crate::sim::Sim) -> (usize, Vec<u64>) {
        let m = s.soft_mem();
        (m.pressed.len(), m.last.iter().map(|l| l.1).collect())
    }
    /// a script: its name, gravity, a bouncy floor too, the start (x, y, vx, vy), the keys held
    type Script = (&'static str, bool, bool, (f64, f64, f64, f64), u32);
    /// the Room's own run (a server's steps): before the first step and after each
    fn room_full(sc: &Script) -> Vec<Full> {
        let (mut room, i) = lab("bouncy", sc.1, sc.2);
        place(&mut room, i, sc.3 .0, sc.3 .1, sc.3 .2, sc.3 .3);
        let (h, id) = (room.players[i].h, room.players[i].id);
        room.sim.set_angular_velocity(h, 0.0);
        let snap = |room: &super::Room| {
            let b = room.sim.body(h);
            let mut jump = vec![];
            super::jump_out(&room.players[i].gj.jump, &mut jump);
            let f = super::footing_of(room, h, &[id]);
            Full { body: [b.px.to_bits(), b.py.to_bits(), b.angle.to_bits(), b.vx.to_bits(), b.vy.to_bits(), b.w.to_bits()], jump, foot: (f.0, f.1, f.4), mem: mem_of(&room.sim) }
        };
        let mut out = vec![snap(&room)];
        for _ in 0..NS {
            room.players[i].keys = sc.4;
            room.step();
            out.push(snap(&room));
        }
        out
    }
    /// what a page run found against the Room: the furthest a replay ended from the Room's place (tiles), the first tick
    /// a replay's end was not the Room's body to the bit, how many replays started from a memory that was not the
    /// Room's of that tick, and how many ended on one
    #[derive(Debug, Default)]
    struct Found {
        far: f64,
        bits: Option<usize>,
        start_mem: usize,
        end_mem: usize,
    }
    impl Found {
        fn off(&self) -> bool {
            self.far > 0.0001 || self.start_mem + self.end_mem > 0
        }
    }
    /// the page against the Room: after each tick the ball put back where the Room had it `lag` ticks before (with the
    /// JumpState and the footing of then on a gravity map, as client.ts reconcile does) and the ticks since replayed;
    /// `lag` 0: stepped straight through. The first tick is always stepped straight, and no replay starts at it: the
    /// page has no footing and no contacts from before its first step (FROM_ONE: the control that replays from it)
    fn page_full(sc: &Script, want: &[Full], lag: usize) -> Found {
        let (map, base) = lab_map("bouncy", sc.1, sc.2);
        let mut p = Pred::open(&map, &base);
        p.ball(1, 1);
        let mut f = Found::default();
        for t in 1..=NS {
            let k0 = if lag == 0 || t == 1 { t } else { t.saturating_sub(lag).max(if FROM_ONE.with(|o| o.get()) { 1 } else { 2 }) };
            let s = &want[k0 - 1];
            if lag > 0 || t == 1 {
                let v = s.body.map(f64::from_bits);
                p.set(1, true, v[0], v[1], v[2], v[3], v[4], v[5]);
                if sc.1 {
                    p.jump(1, &s.jump);
                    p.ground_hint(1, k0 > 1, s.foot.0, s.foot.1, s.foot.2);
                }
                // (the memory the replay starts from: the step's own put-back, made here first; the step's is the same)
                p.soft_rewind(T0 + k0 as u32);
                if mem_of(&p.room.sim) != s.mem {
                    f.start_mem += 1;
                }
            } else if sc.1 {
                p.jump(1, &s.jump);
            }
            for k in k0..=t {
                p.keys(1, sc.4, 0);
                p.step(T0 + k as u32, 1);
            }
            let b = p.room.sim.body(p.room.players[0].h);
            let (b, w) = ([b.px.to_bits(), b.py.to_bits(), b.angle.to_bits(), b.vx.to_bits(), b.vy.to_bits(), b.w.to_bits()], &want[t]);
            if b != w.body && f.bits.is_none() {
                f.bits = Some(t);
            }
            if mem_of(&p.room.sim) != w.mem {
                f.end_mem += 1;
            }
            f.far = f.far.max((f64::from_bits(b[0]) - f64::from_bits(w.body[0])).hypot(f64::from_bits(b[1]) - f64::from_bits(w.body[1])));
        }
        f
    }
    /// slow and fast bouncy hits, with gravity and without: a wall, a floor, both, a key held into them, a jump key
    fn scripts() -> Vec<Script> {
        let fl = 15.0 - R;
        vec![
            ("top-down slow", false, false, (WALL - R - 0.25, 7.5, 1.0, 0.0), 0),
            ("top-down fast", false, false, (WALL - R - 0.25, 7.5, 4.0, 0.0), 0),
            ("top-down key held", false, false, (WALL - R - 0.6, 7.5, 0.0, 0.0), KEY_RIGHT),
            ("gravity floor, slow drop, key into the wall", true, true, (WALL - R - 1.0, fl - 0.1, 0.0, 0.0), KEY_RIGHT),
            ("gravity floor, slow drop", true, true, (8.5, fl - 0.1, 0.0, 0.0), 0),
            ("gravity floor, fast drop", true, true, (8.5, fl - 3.0, 0.0, 0.0), 0),
            ("gravity wall, key held", true, false, (WALL - R - 0.3, 14.5, 0.0, 0.0), KEY_RIGHT),
            ("gravity floor, fast drop, key into the wall", true, true, (WALL - R - 1.5, 7.5, 0.0, 0.0), KEY_RIGHT),
            ("gravity floor, rolling into the wall", true, true, (WALL - R - 2.0, fl - 0.001, 1.5, 0.0), KEY_RIGHT),
            ("gravity floor, jumping, key into the wall", true, true, (WALL - R - 1.0, fl - 0.1, 0.0, 0.0), KEY_RIGHT | KEY_UP),
            ("gravity floor, resting", true, true, (8.5, fl - 0.001, 0.0, 0.0), 0),
            ("gravity floor, a hop then a roll into the wall", true, true, (WALL - R - 4.0, fl - 0.02, 1.5, 0.0), KEY_RIGHT),
        ]
    }

    #[test]
    fn pred_soft_replays_as_the_room() {
        for sc in scripts() {
            let want = room_full(&sc);
            let bounces = want.iter().filter(|w| w.mem.1.contains(&0)).count();
            let st = page_full(&sc, &want, 0);
            assert!(st.bits.is_none() && !st.off(), "{}: stepped straight through, the predictor is not the room: {st:?}", sc.0);
            for lag in [1, 2, 4, 8] {
                let on = page_full(&sc, &want, lag);
                NO_BACK.with(|o| o.set(true));
                let off = page_full(&sc, &want, lag);
                NO_BACK.with(|o| o.set(false));
                eprintln!("soft-full {} ({bounces} slow bounces) lag {lag}: far {:.6} bits {:?} memory off at {} starts {} ends; no put-back far {:.6} memory off at {} {}", sc.0, on.far, on.bits, on.start_mem, on.end_mem, off.far, off.start_mem, off.end_mem);
                assert!(!on.off(), "{} lag {lag}: the replay left the room: {on:?}", sc.0);
                if sc.0 == "top-down slow" || sc.0 == "top-down key held" {
                    assert!(on.bits.is_none(), "{} lag {lag}: not the room's bits: {on:?}", sc.0);
                }
                if bounces > 0 {
                    assert!(off.start_mem > 0, "{} lag {lag}: the control saw nothing: {off:?}", sc.0);
                }
            }
        }
    }

    /// the test above is real (the verifier's two planted bugs passed the first M2 test): with the pressed contacts not
    /// put back (left as the present's, or emptied), or every kept bounce put back one step younger, it fails
    #[test]
    fn pred_soft_plants_fail() {
        for plant in [1u8, 2, 3] {
            let (mut failing, mut runs) = (0, 0);
            for sc in scripts() {
                let want = room_full(&sc);
                for lag in [1, 2, 4, 8] {
                    PLANT.with(|o| o.set(plant));
                    let f = page_full(&sc, &want, lag);
                    PLANT.with(|o| o.set(0));
                    runs += 1;
                    failing += f.off() as usize;
                }
            }
            eprintln!("soft-plant {plant}: {failing} of {runs} runs fail");
            assert!(failing >= 4, "plant {plant} passes: {failing} of {runs} runs fail");
        }
    }

    #[test]
    fn pred_soft_gravity_floor_sweep() {
        let fl = 15.0 - R;
        let (mut n, mut far, mut one) = (0, [0.0f64; 2], [0.0f64; 2]);
        for keys in [KEY_RIGHT, KEY_RIGHT | KEY_UP, 0] {
            for gap in [0.3, 0.6, 1.0, 2.0, 4.0] {
                for drop in [0.001, 0.02, 0.05, 0.1, 0.2, 0.3, 1.0] {
                    for vx in [0.0, 1.5, 4.0] {
                        let sc: Script = ("sweep", true, true, (WALL - R - gap, fl - drop, vx, 0.0), keys);
                        let want = room_full(&sc);
                        for lag in [4, 8] {
                            let on = page_full(&sc, &want, lag);
                            assert!(!on.off(), "keys {keys} gap {gap} drop {drop} vx {vx} lag {lag}: {on:?}");
                            // (the control: from the first tick, with predict_back.rs's put-back off, as before it)
                            FROM_ONE.with(|o| o.set(true));
                            crate::room::predict_back::NO_BACK.with(|o| o.set(true));
                            let c = page_full(&sc, &want, lag);
                            crate::room::predict_back::NO_BACK.with(|o| o.set(false));
                            FROM_ONE.with(|o| o.set(false));
                            let k = (keys & KEY_UP != 0) as usize;
                            far[k] = far[k].max(on.far);
                            one[k] = one[k].max(c.far);
                            n += 1;
                        }
                    }
                }
            }
        }
        eprintln!("soft-sweep {n} runs: no jump key furthest {:.6}, replays from the first tick {:.6}; jump key held {:.6}, from the first tick {:.6}", far[0], one[0], far[1], one[1]);
        assert!(one[0] > 0.02 && one[1] > 0.02, "the control saw nothing: {one:?}");
    }
}
/// (standing on another ball through the page's replays: ball-stand's tests)
#[cfg(test)]
#[path = "ball_stand_pred.rs"]
mod ball_stand_pred;

#[cfg(test)]
#[path = "predict_land.rs"]
mod land;

/// (the gravity league's map options, room-14a: grav-jumps, pad-instant, wall jump off)
#[cfg(test)]
#[path = "grav_opts_test.rs"]
mod grav_opts_test;
/// (port M4 switch round 2: a map whose build puts a wall on a moving body is refused, every other one plays)
#[cfg(test)]
#[path = "floor_gap_test.rs"]
mod floor_gap_test;
/// (port M4 switch round 4: the gate inside every room's constructor, room.rs room_gate)
#[cfg(test)]
#[path = "room_gate_test.rs"]
mod room_gate_test;
#[cfg(test)]
#[path = "launch_jump_test.rs"]
mod launch_jump_test;
#[cfg(test)]
#[path = "wall_kick_key_test.rs"]
mod wall_kick_key_test;
#[cfg(test)]
#[path = "slope_roll_test.rs"]
mod slope_roll_test;
