//! The extra powerups' power on the ball (shared/powers.ts applyPowerFlags and physics.ts BallPower, fitBall, fields,
//! Brakes and the Heavy powerup): Shrink, Grow, Feather, Bounce, Brakes, Magnet, Repel and Heavy. The room sets a
//! ball's power from its powerups before its input each tick (Room.powerTick) and at its spawn; the fixture is made
//! again when its size, mass or bounce changes (fitBall: B3Body.destroyFixture and createFixture, the facade's calls in
//! its order), and a pop puts the power back to normal (resetPower). The snapshot's flags and its Heavy block carry it.
use super::{Event, Room, POWERUPS};
use crate::sim::DT;

/// constants.ts POWER, the parts here
const SHRINK_SCALE: f64 = 0.7;
const GROW_SCALE: f64 = 1.35;
const LIGHT_DENSITY: f64 = 0.5;
const LIGHT_ACCEL: f64 = 1.35;
const MAGNET_RADIUS: f64 = 5.0;
const MAGNET_PULL: f64 = 9.0;
const REPEL_RADIUS: f64 = 5.0;
const REPEL_PUSH: f64 = 18.0;
const BOUNCY_RESTITUTION: f64 = 0.9;
pub(crate) const BRAKE_DECEL: f64 = 21.0;
pub(crate) const HEAVY_TICKS: u32 = 180;
/// abilitySets.ts ABIL.heavy: the mass multiple and the acceleration share while heavy
const HEAVY_MASS: f64 = 3.5;
pub(crate) const HEAVY_ACCEL: f64 = 0.55;

pub const PU_INVIS: usize = 4;
pub const PU_SHRINK: usize = 5;
pub const PU_GROW: usize = 6;
pub const PU_LIGHT: usize = 7;
pub const PU_MAGNET: usize = 9;
pub const PU_REPEL: usize = 10;
pub const PU_BOUNCY: usize = 11;
pub const PU_BRAKE: usize = 12;
pub const PU_MINE: usize = 14;
pub const PU_BLINK: usize = 15;
pub const PU_SWAP: usize = 16;
pub const PU_HEAVY: usize = 26;
/// physics.ts ACT_BRAKE, ACT_HEAVY
pub const ACT_BRAKE: u32 = 3;
pub const ACT_HEAVY: u32 = 13;

/// constants.ts POWER_GROUPS (move, bomb, size, weight, field), by POWERUPS index: a pickup replaces the others of its
/// groups
const GROUPS: [&[usize]; 5] = [&[8, 15, 17, 12, 16, 13, 19, 24, 26, 27, 28], &[1, 3, 18, 14, 25], &[5, 6], &[6, 7], &[9, 10, 4]];
/// constants.ts replacedBy: the others of each group the kind is in, in POWER_GROUPS order, each once
pub fn replaced_by(kind: usize) -> Vec<usize> {
    let mut out = vec![];
    for g in GROUPS {
        if g.contains(&kind) {
            for &k in g.iter() {
                if k != kind && !out.contains(&k) {
                    out.push(k);
                }
            }
        }
    }
    out
}

/// powers.ts PU_FLAG: the snapshot flag each extra powerup shows as, by POWERUPS index (0: none)
pub fn pu_flag(kind: usize) -> u32 {
    match kind {
        3 => (1 << 9) | 32,
        PU_INVIS => 1 << 10,
        PU_SHRINK => 1 << 11,
        PU_GROW => 1 << 12,
        PU_LIGHT => 1 << 13,
        8 => 1 << 14,
        PU_MAGNET => 1 << 15,
        PU_REPEL => 1 << 16,
        PU_BOUNCY => 1 << 17,
        PU_BRAKE => 1 << 18,
        13 => 1 << 19,
        PU_MINE => 1 << 20,
        PU_BLINK => 1 << 21,
        PU_SWAP => 1 << 29,
        18 => 32,
        _ => 0,
    }
}

/// the ball's power from its powerups (physics.ts BallPower's parts here; newPower's values)
#[derive(Clone, Debug)]
pub struct Pw {
    /// radius as a share of normal, density, acceleration multiple, restitution (0: normal), the two fields
    pub scale: f64,
    pub density: f64,
    pub accel: f64,
    pub bounce: f64,
    pub magnet: bool,
    pub repel: bool,
    /// what the action key does, as set at the last power tick (BallPower.act)
    pub act: u32,
    /// the Heavy powerup: ticks of heavy left to spend, and heavy now
    pub hvy: u32,
    pub hv_on: bool,
    /// the fixture's density (B3Fixture.density: fitBall compares it)
    pub fix_dens: f64,
    /// Blink's charges (moves.rs)
    pub blink: u32,
    /// Player.portalReady: no portal takes the ball before this tick (a swap's landing, moves.rs)
    pub portal_ready: u32,
    /// Cloak: the enemies who can see this ball now (Player.seenBy, cloak.rs)
    pub seen_by: Vec<u8>,
    /// abilities.ts AbState (abilities.rs; None until the ball first plays its abilities)
    pub ab: Option<super::abilities::AbState>,
    /// Player.aim: the input's aim (0 none, else 1 + a 4096th of a turn), the player's own (kept through a pop)
    pub aim: u32,
    /// boost.ts BoostState.m: the Boost meter (boost.rs; the body's, so kept through a pop, set at each spawn)
    pub boost: u32,
    /// items.ts ItemState: the item held (items.rs; the body's, so kept through resetPower; a pop and a spawn clear it)
    pub item: super::items::ItemSt,
    /// boost.ts BoostState.on: it boosted when last asked (boostStep, shellKeys; setBoost clears it)
    pub boost_on: bool,
    /// pieces.ts PieceState's cannon part (cannon.rs; a pop clears it)
    pub cn: super::cannon::CanState,
    /// BallPower.jumpKey: the Jump key as last read (hopWanted, airKeys, shellKeys: a fresh press in the arena)
    pub jump_key: bool,
    /// multi-layer maps (layers.rs): the ball's floor (BallPower.layer), the floor the room last saw it on
    /// (Player.floorWas: the player's, kept through a pop) and the layer of its next spawn spot (a Spot's third number)
    pub fl: super::layers::BallFloor,
    /// Player.padLock: the swap pad the ball last landed on, until it rolls off it (swappad.rs; kept through a pop)
    pub pad_lock: Option<usize>,
    /// Rocket's gauge and Spin dash's charge (spinrocket.rs; kept through a power reset that keeps charges)
    pub sr: super::spinrocket::SrState,
}

/// the room's own state for the extra powerups: Mines on the floor and the last one's number, the blinks this tick
#[derive(Clone, Debug, Default)]
pub struct RoomPowers {
    pub mines: Vec<super::moves::Mine>,
    pub mine_n: u32,
    pub blinks: Vec<super::moves::Blinked>,
    /// Cloak: per viewer, the cloaked balls left out of their snapshot this tick (cloak.rs)
    pub hidden: Vec<(u8, Vec<u8>)>,
    /// Mystery powerups this game (shared/puMystery.ts): every orb that's up goes out as PU_HIDDEN, no next powerup
    pub mystery: bool,
    /// Room.hookState as hookSync last left it: each ball with hooks left or one out, by id, and its hook's end tick
    pub hooks: Option<Vec<(u8, Option<u32>)>>,
    /// Room.hookState itself, as the state carries it ({id, n, h?} by id; None: undefined)
    pub hook_json: Option<Vec<serde_json::Value>>,
    /// the game's abilities this tick (abilities.rs sync_abilities)
    pub ab: Option<super::abilities::AbCfg>,
    /// the arrows in flight and this tick's hits (arrows.rs; a new map's world has none)
    pub abw: super::arrows::AbWorld,
    /// the boost pads (boost.rs; a new map's own)
    pub boost: super::boost::BoostRoom,
    /// the item pads (items.rs; a new map's own)
    pub items: super::items::ItemRoom,
    /// tilt switches and the floor's tilt now (tiltsw.rs; a new map's own)
    pub tilt: super::tiltsw::TiltRoom,
}
impl Default for Pw {
    fn default() -> Self {
        Pw { scale: 1.0, density: 1.0, accel: 1.0, bounce: 0.0, magnet: false, repel: false, act: 0, hvy: 0, hv_on: false, fix_dens: 1.0, blink: 0, portal_ready: 0, seen_by: vec![], ab: None, aim: 0, boost: super::boost::START, item: Default::default(), boost_on: false, jump_key: false, fl: Default::default(), cn: Default::default(), pad_lock: None, sr: Default::default() }
    }
}
impl Pw {
    /// resetPower: everything back to normal, keeping the charges (Heavy's ticks) unless `keep` is false
    /// (resetPower is the body's power; portalReady and seenBy are the player's own and stay; a pop clears seenBy
    /// itself, Room.pop)
    pub fn reset(&mut self, keep: bool) {
        let sr = self.sr;
        let (hvy, blink, fix, ready, seen, aim, boost, item, boost_on) = (self.hvy, self.blink, self.fix_dens, self.portal_ready, std::mem::take(&mut self.seen_by), self.aim, self.boost, std::mem::take(&mut self.item), self.boost_on);
        // (the Boost meter and its flag are boost.ts's own, kept; the Jump key is the power's, cleared)
        // (the ball's floor goes back to the ground; the player's floorWas and spawn spot stay: layers.rs)
        let fl = super::layers::BallFloor { floor: 0, ..self.fl };
        // (Player.padLock is the player's, swappad.rs)
        let pad_lock = self.pad_lock;
        *self = Pw { fix_dens: fix, portal_ready: ready, seen_by: seen, aim, boost, item, boost_on, fl, pad_lock, ..Default::default() };
        if keep {
            self.hvy = hvy;
            self.blink = blink;
            self.sr = super::spinrocket::SrState { chg: 0, burn: false, ..sr };
        }
    }
}

/// puMystery.ts PU_HIDDEN: an orb that's up, its kind not told
pub const PU_HIDDEN: u32 = 255;
/// Room.puMystery: a private game's (public games always show the kinds): the host's rule (rules.ts puMystery: 1
/// Shown, 2 Mystery), else the map's own (MapDef.puMystery)
pub fn mystery_on(base: &serde_json::Value, map: &serde_json::Value) -> bool {
    if base["isPrivate"].as_bool() != Some(true) {
        return false;
    }
    match base["settings"]["rules"]["puMystery"].as_f64().unwrap_or(0.0) as i64 {
        1 => false,
        2 => true,
        _ => map["puMystery"].as_bool() == Some(true),
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.featWire: a feature's state as clients get it (a Mystery game's orb that's up is PU_HIDDEN)
    pub(crate) fn feat_wire(&self, i: usize, s: u32) -> u32 {
        if s != 0 && self.pz.mystery && self.feats[i].kind == super::FeatKind::Powerup { PU_HIDDEN } else { s }
    }
    /// physics.ts radiusOf: the ball's radius now (its fixture's)
    pub(crate) fn radius_of(&self, i: usize) -> f64 {
        let p = &self.players[i];
        if p.h < 0 {
            return self.phys.ball_radius;
        }
        self.sim.shapes.get(p.shape as usize).and_then(|s| s.as_ref()).map_or(self.phys.ball_radius, |s| s.radius)
    }
    /// powers.ts applyPowerFlags from the ball's powerups now (Room.ballFlags' powerup part): size, mass, acceleration,
    /// bounce, the fields and the action key
    pub(crate) fn apply_power(&mut self, i: usize) {
        let t = self.tick;
        let act = self.act(i);
        let p = &mut self.players[i];
        let on = |k: usize| p.pu[k] > t;
        let (shrink, grow, light) = (on(PU_SHRINK), on(PU_GROW), on(PU_LIGHT));
        p.pw.scale = if shrink { SHRINK_SCALE } else if grow { GROW_SCALE } else { 1.0 };
        p.pw.density = (if shrink { 1.0 / (SHRINK_SCALE * SHRINK_SCALE) } else { 1.0 }) * if light { LIGHT_DENSITY } else { 1.0 };
        p.pw.accel = if light { LIGHT_ACCEL } else { 1.0 };
        p.pw.bounce = if on(PU_BOUNCY) { BOUNCY_RESTITUTION } else { 0.0 };
        p.pw.magnet = on(PU_MAGNET);
        p.pw.repel = on(PU_REPEL);
        p.pw.act = act;
        let (h, b) = (p.h, p.pw.bounce);
        self.sync_bounce(h, b);
    }
    /// the pre-solve's view of a ball's Bounce (physics.ts powers.get(body).bounce)
    pub(crate) fn sync_bounce(&mut self, h: i32, b: f64) {
        if h < 0 {
            return;
        }
        if b != 0.0 {
            self.sim.ball_bounce.insert(h, b);
        } else {
            self.sim.ball_bounce.remove(&h);
        }
    }
    /// resetPower at a pop (keep: the charges stay) or a leave
    pub(crate) fn reset_power(&mut self, i: usize, keep: bool) {
        // (out of any cannon: its gravity back, cannon.rs)
        self.cannon_out(i);
        // (a Spin dash charge dropped: its spin off the body, spinrocket.rs)
        self.sr_drop(i);
        self.players[i].pw.reset(keep);
        // (a pop forgets who had seen it: Room.pop's seenBy)
        self.players[i].pw.seen_by.clear();
        let h = self.players[i].h;
        self.sync_bounce(h, 0.0);
    }
    /// physics.ts fitBall: the ball's fixture made to match its power (size, mass, bounce); nothing when it does. The
    /// facade's B3Body.destroyFixture (the contacts dropped, the shape gone, planck's mass with no fixture) then
    /// createFixture (the def, the circle, the moving flag, planck's mass for it), each mass step only while the ball
    /// isn't frozen (a frozen ball's mass is set by hand: customMass)
    pub(crate) fn fit_ball(&mut self, i: usize) {
        let p = &self.players[i];
        if p.h < 0 || p.shape < 0 {
            return;
        }
        let r = self.phys.ball_radius * p.pw.scale;
        let rest = if p.pw.bounce != 0.0 { p.pw.bounce } else { self.phys.wall_restitution };
        // (heavyOn: the Heavy powerup on, or the Heavy ability's key held, abilities.rs)
        let dens = if p.pw.hv_on || p.pw.ab.as_ref().map_or(false, |a| a.hv) { p.pw.density * HEAVY_MASS } else { p.pw.density };
        // (a predictor's room: a ball the page's mode fitted, Dungeon's foes, has that size and weight: predict_foes.rs)
        let (r, dens) = self.pred_fit(i).unwrap_or((r, dens));
        let Some(s) = self.sim.shapes.get(p.shape as usize).and_then(|s| s.as_ref()) else { return };
        // (and the ball's shape is the world's, boxy.rs)
        // (and the shape rule's, shapes.rs)
        let want_s = if self.world_box() { 0 } else { self.sim.shape_w };
        if self.world_box() == self.sim.boxes.contains(&p.h) && want_s == self.shape_of_body(p.h) && s.radius == r && p.pw.fix_dens == dens && s.restitution == rest {
            return;
        }
        let (h, old, iced, id) = (p.h, p.shape, p.iced, p.id);
        // (the fixture's filter as it is now: the air's while airborne, air.rs)
        let (cat, mask) = if self.airborne(i) { (super::air::CAT_AIR, super::air::CAT_WALL_AIR) } else { (p.cat, p.mask) };
        let fric = self.phys.ball_friction;
        // (a ball shape, Box movement: the world's or the body's is the box, boxy.rs)
        if self.fit_box(i, r, dens, rest, cat, mask) || self.fit_shape(i, r, dens, rest, cat, mask) {
            return;
        }
        self.sim.contacts.retain(|_, c| c.sa != old && c.sb != old);
        self.sim.shapes[old as usize] = None;
        // (planck's Circle.computeMass, summed by resetMassData)
        let mass = dens * std::f64::consts::PI * r * r;
        let inertia = mass * (0.5 * r * r + 0.0);
        let sh = unsafe {
            unsafe { crate::tb2::destroy_shape(self.sim.w, old, 0) };
            if !iced {
                crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
            }
            crate::tb2::tb_def(dens as f32, fric as f32, rest as f32, cat, mask, 0, 18);
            let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, r as f32);
            crate::tb2::tb_shape_set_fast(sh, 1);
            if !iced {
                crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
            }
            sh
        };
        self.sim.shapes.grow_to(sh as usize + 1);
        self.sim.shapes[sh as usize] = Some(crate::sim::ShapeInfo { body: h, kind: crate::sim::Kind::Ball, ball_id: id, friction: fric, restitution: rest, sensor: false, fast: true, round: true, circle: true, edge: None, radius: r, poly: None });
        let p = &mut self.players[i];
        p.shape = sh;
        p.group = 0;
        p.pw.fix_dens = dens;
        p.base_mass = mass;
        p.base_inertia = inertia;
        if !iced {
            p.mass = mass;
            p.inertia = inertia;
        }
    }
    /// Room.powerTick's end: the power from the powerups, then the fixture to match
    pub(crate) fn power_tick(&mut self, i: usize) {
        let t = self.tick;
        // (Heavy: ends with its last tick of heavy spent; ended, the ball is light again)
        if self.players[i].pu[PU_HEAVY] > t && self.players[i].pw.hvy == 0 {
            self.players[i].pu[PU_HEAVY] = 0;
            let id = self.players[i].id;
            self.events.push(Event::PuEnd { id, kind: PU_HEAVY });
        }
        if self.players[i].pu[PU_HEAVY] <= t {
            self.players[i].pw.hvy = 0;
            self.players[i].pw.hv_on = false;
        }
        self.sr_tick(i);
        self.apply_power(i);
        self.fit_ball(i);
    }
    /// Room.spaceTurn: Brakes let go of with something else behind them go to the back of Space's order
    pub(crate) fn space_turn(&mut self, i: usize) {
        let p = &self.players[i];
        if p.pw.act != ACT_BRAKE || !p.action || p.keys & 16 != 0 {
            return;
        }
        let t = self.tick;
        let held = super::SPACE_KINDS.iter().filter(|k| p.pu[super::pu_index(k)] > t).count();
        if held > 1 {
            self.players[i].pu_at[PU_BRAKE] = t;
        }
    }
    /// physics.ts applyInput's Heavy powerup: heavy while Space is held with some left, a tick of it spent each tick it's
    /// on; the fixture made again when it turns on or off
    pub(crate) fn heavy_press(&mut self, i: usize, keys: u32, act: u32, stunned: bool) {
        let pw = &mut self.players[i].pw;
        if act != ACT_HEAVY && !pw.hv_on {
            return;
        }
        let was = pw.hv_on;
        let on = keys & 16 != 0 && !stunned && act == ACT_HEAVY && pw.hvy > 0;
        if on {
            pw.hvy -= 1;
        }
        pw.hv_on = on;
        if on != was {
            self.fit_ball(i);
        }
    }
    /// Feather's and Heavy's share of the acceleration (applyInput, after the floor's)
    pub(crate) fn power_accel(&self, i: usize, accel: f64) -> f64 {
        let pw = &self.players[i].pw;
        let mut a = accel;
        if pw.accel != 1.0 {
            a *= pw.accel;
        }
        if pw.hv_on || pw.ab.as_ref().map_or(false, |a| a.hv) {
            a *= HEAVY_ACCEL;
        }
        a
    }
    /// physics.ts fields: each ball with Magnet or Repel pulls or pushes the other team's balls on the floor near it,
    /// sources and targets in the world's body list order (newest first)
    pub(crate) fn fields(&mut self, order: &[usize]) {
        if !order.iter().any(|&k| { let p = &self.players[k]; (p.pw.magnet || p.pw.repel) && self.sim.body(p.h).active && !self.airborne(k) && !self.in_cannon(k) }) {
            return;
        }
        let src: Vec<usize> = order.iter().copied().filter(|&k| { let p = &self.players[k]; (p.pw.magnet || p.pw.repel) && self.sim.body(p.h).active && !self.airborne(k) && !self.in_cannon(k) }).collect();
        for s in src {
            let (sh, steam, mag, rep) = { let p = &self.players[s]; (p.h, p.team, p.pw.magnet, p.pw.repel) };
            let (cx, cy) = (self.sim.body(sh).px, self.sim.body(sh).py);
            for &k in order {
                let (h, team) = (self.players[k].h, self.players[k].team);
                // (and only balls on the same floor: layers.rs)
                // (nor a ball in a cannon, cannon.rs)
                if h == sh || !self.sim.body(h).active || self.airborne(k) || team == 0 || team == steam || !self.floors_meet(k, s) || self.in_cannon(k) {
                    continue;
                }
                let (qx, qy) = (self.sim.body(h).px, self.sim.body(h).py);
                let (dx, dy) = (qx - cx, qy - cy);
                let d = super::js_hypot(dx, dy);
                if d < 1e-6 {
                    continue;
                }
                let mut a = 0.0;
                if mag && d < MAGNET_RADIUS {
                    a -= MAGNET_PULL * (1.0 - d / MAGNET_RADIUS);
                }
                if rep && d < REPEL_RADIUS {
                    a += REPEL_PUSH * (1.0 - d / REPEL_RADIUS);
                }
                if a == 0.0 {
                    continue;
                }
                let (vx, vy) = (self.sim.body(h).vx, self.sim.body(h).vy);
                self.sim.set_velocity(h, vx + (dx / d) * a * DT, vy + (dy / d) * a * DT);
            }
        }
    }
    /// Room.hookSync after the timers: a hook that caught since the last look and still holds, everyone hears it (a
    /// hook let go in the same tick, by a swap or a portal taking the ball past its rope, never is)
    pub(crate) fn hook_sync(&mut self) {
        let t = self.tick;
        if self.pz.hooks.is_none() && !self.players.iter().any(|p| p.pu[17] > t) {
            return;
        }
        let mut list: Vec<(u8, Option<u32>, f64, f64)> = self.players.iter().filter(|p| p.alive && p.h >= 0 && (p.grapple > 0 || p.hook.is_some())).map(|p| (p.id, p.hook.map(|h| h.3), p.hook.map_or(0.0, |h| h.0), p.hook.map_or(0.0, |h| h.1))).collect();
        list.sort_by_key(|e| e.0);
        let was = self.pz.hooks.take().unwrap_or_default();
        for &(id, end, x, y) in &list {
            if end.is_some() && was.iter().find(|w| w.0 == id).and_then(|w| w.1) != end {
                self.events.push(Event::Hook { id, x, y });
            }
        }
        let jn = super::statemsg::jn;
        // (a hook on a crate: its contraption index + 1 and the point in its frame after, contraptions.rs)
        let on_crate: Vec<Option<(usize, f64, f64)>> = (0..self.players.len()).map(|k| self.ct_hook_of(k)).collect();
        let mut js: Vec<(u8, serde_json::Value)> = self.players.iter().enumerate().filter(|(_, p)| p.alive && p.h >= 0 && (p.grapple > 0 || p.hook.is_some())).map(|(k, p)| {
            (p.id, match p.hook {
                Some((x, y, len, end)) => match on_crate[k] {
                    Some((ci, lx, ly)) => serde_json::json!({ "id": p.id, "n": p.grapple, "h": [jn(x), jn(y), jn(len), end, ci + 1, jn(lx), jn(ly)] }),
                    None => serde_json::json!({ "id": p.id, "n": p.grapple, "h": [jn(x), jn(y), jn(len), end] }),
                },
                None => serde_json::json!({ "id": p.id, "n": p.grapple }),
            })
        }).collect();
        js.sort_by_key(|h| h.0);
        self.pz.hook_json = (!js.is_empty()).then(|| js.into_iter().map(|h| h.1).collect());
        self.pz.hooks = (!list.is_empty()).then(|| list.into_iter().map(|e| (e.0, e.1)).collect());
    }
    /// the snapshot's extra powerup flags (powers.ts powerFlags: PU_FLAG, Dash's charges; the action code is the
    /// room's) for a live ball
    pub(crate) fn pu_flags(&self, i: usize) -> u32 {
        let (p, t) = (&self.players[i], self.tick);
        let mut f = 0;
        for k in 0..POWERUPS.len() {
            if p.pu[k] > t {
                f |= pu_flag(k);
            }
        }
        if f & (1 << 14) != 0 {
            f |= p.dash.min(3) << 22;
        }
        if f & (1 << 21) != 0 {
            f |= p.pw.blink.min(3) << 24;
        }
        f
    }
}
