//! Water ('?') and sand ('§') on a side-view gravity map (water.ts wetSide, sand.ts sandSide, physics.ts applyInput's
//! gravity path): a water tile is a block of water and a sand tile a soft floor. How wet (or sunk) a ball is: the share
//! of its height [y − r, y + r] in such tiles down the column through its center, with the deepest tile's depth k; a
//! wet ball's top is out when the point just past it, away from gravity, is dry (it can jump out).
//! In water: top speed and acceleration fall by the depth times the wet share, drag eases toward waterSwimDamping (not
//! while rising from a jump), the part under water floats (gravity cancelled and waterBuoy more), up and down swim, the
//! air jump comes back, and up with the top out jumps out; anything faster than you swim bleeds off (waterSurge
//! sideways, waterPlunge up and down past waterSwimMax). No Ground Pound or Glide in water, no Nimble or Box fall.
//! In sand: slower and draggier by its depth times how far it holds the ball (sunk over sandRest, up to 1); sand that
//! holds half or more is ground, and a jump out of it is sandJump lower; the sand damps a fall, brakes a fast plunge
//! and holds the ball up (all of gravity at its rest depth, up to sandHold); sideways speed past top speed bleeds off.
use super::*;

/// water.ts SIDE_STEPS: the points down a ball's middle wetSide samples with pool objects on the map
const SIDE_STEPS: usize = 16;
/// the room's water and sand numbers on a gravity map (PHYS)
pub struct GWet {
    swim_damping: f64,
    buoy: f64,
    swim_accel: f64,
    swim_max: f64,
    jump_out: f64,
    plunge: f64,
    surge: f64,
    water_max: f64,
    water_accel: f64,
    sand_max: f64,
    sand_accel: f64,
    sand_damping: f64,
    sand_surge: f64,
    sand_sink: f64,
    sand_hold: f64,
    sink_damp: f64,
    sand_plunge: f64,
    pub sand_jump: f64,
    /// the ball pit (pit.rs): swimming up and diving down through it
    pit_swim_accel: f64,
    pit_swim_max: f64,
    pit_dive_accel: f64,
    pit_dive_max: f64,
}

impl GWet {
    pub fn of(ph: &Value) -> GWet {
        let n = |k: &str| ph[k].as_f64().unwrap_or(0.0);
        GWet {
            swim_damping: n("waterSwimDamping"),
            buoy: n("waterBuoy"),
            swim_accel: n("waterSwimAccel"),
            swim_max: n("waterSwimMax"),
            jump_out: n("waterJumpOut"),
            plunge: n("waterPlunge"),
            surge: n("waterSurge"),
            water_max: n("waterMax"),
            water_accel: n("waterAccel"),
            sand_max: n("sandMax"),
            sand_accel: n("sandAccel"),
            sand_damping: n("sandDamping"),
            sand_surge: n("sandSurge"),
            sand_sink: n("sandSink"),
            sand_hold: n("sandHold"),
            sink_damp: n("sandSinkDamp"),
            sand_plunge: n("sandPlunge"),
            sand_jump: n("sandJump"),
            pit_swim_accel: n("pitSwimAccel"),
            pit_swim_max: n("pitSwimMax"),
            pit_dive_accel: n("pitDiveAccel"),
            pit_dive_max: n("pitDiveMax"),
        }
    }
}

/// water.ts Wet on a gravity map: wet share, depth, top out
#[derive(Clone, Copy)]
pub struct Wq {
    pub wet: f64,
    pub k: f64,
    pub top: bool,
}
/// sand.ts Sunk on a gravity map: sunk share, depth, and how far the sand holds the ball (sd)
#[derive(Clone, Copy)]
pub struct Sq {
    pub sunk: f64,
    pub k: f64,
    pub sd: f64,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// a water tile's depth at a cell (None: no water tile)
    /// (l: the ball's floor, a multi-layer map's: its own layer's tiles and pools, physics.ts waterHere's layer view)
    fn water_cell(&self, cx: f64, cy: f64, l: u8) -> Option<f64> {
        let w = self.water.as_ref()?;
        let g = self.grid_on(l);
        if cx < 0.0 || cy < 0.0 || cy >= g.len() as f64 || cx >= g[0].len() as f64 || g[cy as usize][cx as usize] != water::WATER_TILE {
            return None;
        }
        w.wet_top(g, cx + 0.5, cy + 0.5, l)
    }
    /// a sand tile's depth at a cell (None: no sand tile)
    fn sand_cell(&self, cx: f64, cy: f64, l: u8) -> Option<f64> {
        let g = self.grid_on(l);
        if cx < 0.0 || cy < 0.0 || cy >= g.len() as f64 || cx >= g[0].len() as f64 || g[cy as usize][cx as usize] != '§' {
            return None;
        }
        self.sand_at(cx + 0.5, cy + 0.5, l)
    }
    /// physics.ts waterHere on a gravity map (wetSide; f −1 in a flip zone): None dry
    pub(crate) fn wet_side(&self, i: usize, f: f64) -> Option<Wq> {
        self.water.as_ref()?;
        let h = self.players[i].h;
        let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
        let r = self.radius_of(i);
        let fl = self.floor_of(i);
        // (with pool objects: the share of SIDE_STEPS points down the ball's middle in water, tile or pool, wetTop's
        // depth at each)
        if self.water.as_ref().map_or(false, |w| w.has_pools()) {
            let at = |py: f64| self.water_depth_on(x, py, fl);
            let (mut n, mut k) = (0, 0.0f64);
            for s in 0..SIDE_STEPS {
                if let Some(d) = at(y - r + ((s as f64 + 0.5) * 2.0 * r) / SIDE_STEPS as f64) {
                    n += 1;
                    k = k.max(d);
                }
            }
            if n == 0 {
                return None;
            }
            return Some(Wq { wet: n as f64 / SIDE_STEPS as f64, k, top: at(y - f * (r + 0.02)).is_none() });
        }
        let cx = x.floor();
        let (mut sum, mut k) = (0.0, 0.0f64);
        let mut cy = (y - r).floor();
        while cy <= (y + r).floor() {
            if let Some(d) = self.water_cell(cx, cy, fl) {
                sum += (cy + 1.0).min(y + r) - cy.max(y - r);
                k = k.max(d);
            }
            cy += 1.0;
        }
        if sum <= 0.0 {
            return None;
        }
        let top = self.water_cell(cx, (y - f * (r + 0.02)).floor(), fl).is_none();
        let wet = (sum / (2.0 * r)).min(1.0);
        (wet > 0.0).then_some(Wq { wet, k, top })
    }
    /// physics.ts sandHere on a gravity map (sandSide), with sd: None out of sand
    pub(crate) fn sand_side(&self, i: usize) -> Option<Sq> {
        self.belts.as_ref()?;
        let h = self.players[i].h;
        let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
        let r = self.radius_of(i);
        let fl = self.floor_of(i);
        let cx = x.floor();
        let (mut sum, mut k) = (0.0, 0.0f64);
        let mut cy = (y - r).floor();
        while cy <= (y + r).floor() {
            if let Some(d) = self.sand_cell(cx, cy, fl) {
                sum += (cy + 1.0).min(y + r) - cy.max(y - r);
                k = k.max(d);
            }
            cy += 1.0;
        }
        if sum <= 0.0 {
            return None;
        }
        let sunk = (sum / (2.0 * r)).min(1.0);
        let rest = self.grav.as_ref().map_or(0.2, |g| g.wet.sand_sink) * k;
        (sunk > 0.0).then_some(Sq { sunk, k, sd: (sunk / rest).min(1.0) })
    }
    /// the ball's water and sand now (water wins where both are; f: −1 in a flip zone)
    pub(crate) fn grav_wet(&self, i: usize, f: f64) -> (Option<Wq>, Option<Sq>) {
        let wq = self.wet_side(i, f);
        let sq = if wq.is_some() { None } else { self.sand_side(i) };
        (wq, sq)
    }
    /// applyInput's water and sand on a gravity map: top speed, acceleration and drag (base: the map's drag, none
    /// while rising from a jump), or None dry
    pub(crate) fn grav_wet_tune(&self, i: usize, max: f64, accel: f64, base: f64) -> Option<(f64, f64, f64)> {
        let g = self.grav.as_ref()?;
        let h = self.players[i].h;
        let f = { let b = self.sim.body(h); if self.grav_scale_on(b.px, b.py, self.floor_of(i)) < 0.0 { -1.0 } else { 1.0 } };
        let (wq, sq) = self.grav_wet(i, f);
        let rising = self.players[i].gj.jump.rising;
        let w = &g.wet;
        if let Some(q) = wq {
            let s = q.wet * q.k;
            let m = max * f64::max(0.2, 1.0 - (1.0 - w.water_max) * s);
            let a = accel * f64::max(0.2, 1.0 - (1.0 - w.water_accel) * s);
            return Some((m, a, if rising { base } else { base + (w.swim_damping - base) * s }));
        }
        let q = sq?;
        let s = q.k * q.sd;
        let m = max * f64::max(0.2, 1.0 - (1.0 - w.sand_max) * s);
        let a = accel * f64::max(0.2, 1.0 - (1.0 - w.sand_accel) * s);
        Some((m, a, if rising { base } else { base + (w.sand_damping - base) * s }))
    }
}

/// applyInput's water after the grip (gy: gravity here, signed; jy: up −1, down 1 as your gravity has it): it floats
/// you, you swim, the air jump comes back, and up with your top out jumps out. (vy, jumped)
pub(crate) fn water_swim(w: &GWet, q: Wq, j: &mut super::gravity::JumpState, vy: f64, gy: f64, f: f64, jy: f64, jump_speed: f64) -> (f64, bool) {
    let mut vy = vy - gy * (1.0 + w.buoy * q.k) * q.wet * crate::sim::DT;
    let sw = w.swim_accel * q.wet * crate::sim::DT;
    if jy < 0.0 && vy * f > -w.swim_max {
        vy -= f * sw;
    }
    if jy > 0.0 && vy * f < w.swim_max {
        vy += f * sw;
    }
    if q.wet > 0.5 {
        j.give_air();
    }
    if jy < 0.0 && q.top && q.wet >= 0.3 && vy * f < 1.0 && j.cooldown == 0 {
        vy = -f * jump_speed * w.jump_out;
        j.cooldown = 12;
        j.rising = true;
        return (vy, true);
    }
    (vy, false)
}
/// applyInput's sand, not while rising: it damps you, brakes a fast plunge and holds you up
pub(crate) fn sand_hold(w: &GWet, q: Sq, vy: f64, gy: f64, f: f64) -> f64 {
    let dt = crate::sim::DT;
    let mut vy = vy - vy * f64::min(1.0, w.sink_damp * q.sd * dt);
    if vy * f > 1.5 {
        vy -= f * (vy * f - 1.5) * f64::min(1.0, w.sand_plunge * q.sd * q.k * dt);
    }
    vy - gy * f64::min(w.sand_hold, q.sunk / (w.sand_sink * q.k)) * dt
}
/// the end of applyInput: water and sand hold back anything faster than you swim or roll there (not while rising)
pub(crate) fn wet_surge(w: &GWet, wq: Option<Wq>, sq: Option<Sq>, vx: f64, vy: f64, max: f64) -> (f64, f64) {
    let dt = crate::sim::DT;
    let (mut vx, mut vy) = (vx, vy);
    let sign = |v: f64| if v > 0.0 { 1.0 } else if v < 0.0 { -1.0 } else { v };
    if let Some(q) = wq {
        let r = f64::min(1.0, w.surge * q.wet * q.k * dt);
        let ry = f64::min(1.0, w.plunge * q.wet * q.k * dt);
        if vx.abs() > max {
            vx -= sign(vx) * (vx.abs() - max) * r;
        }
        if vy.abs() > w.swim_max {
            vy -= sign(vy) * (vy.abs() - w.swim_max) * ry;
        }
    }
    if let Some(q) = sq {
        let r = f64::min(1.0, w.sand_surge * q.k * q.sd * dt);
        if vx.abs() > max {
            vx -= sign(vx) * (vx.abs() - max) * r;
        }
    }
    (vx, vy)
}

/// applyInput's ball pit: up swims up through the pit balls (gravity cancelled too), down dives, and at the top of the
/// pit up jumps out (top: the point 0.6 above, as your gravity has it, is out of the pit). (vy, jumped)
#[allow(clippy::too_many_arguments)]
pub(crate) fn pit_swim(w: &GWet, j: &mut super::gravity::JumpState, vy: f64, gy: f64, f: f64, jy: f64, top_out: bool, jump_speed: f64) -> (f64, bool) {
    let dt = crate::sim::DT;
    let mut vy = vy;
    if jy < 0.0 && vy * f > -w.pit_swim_max {
        vy -= (gy + f * w.pit_swim_accel) * dt;
    }
    if jy > 0.0 && vy * f < w.pit_dive_max {
        vy += f * w.pit_dive_accel * dt;
    }
    if jy < 0.0 && j.cooldown == 0 && top_out {
        vy = -f * jump_speed * w.sand_jump;
        j.cooldown = 12;
        j.rising = true;
        return (vy, true);
    }
    (vy, false)
}
