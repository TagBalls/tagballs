//! botOrbWait.ts: a bot sent to an orb that isn't up yet waits just outside its circle, then rolls in as it appears.
use super::consts::PHYS;
use super::jsnum::{atan2, cos, hypot, max, sin};
use super::view::{FeatType, Feature};
use super::w3shared::{tile, by_cell_at, is_diag_char, is_solid_char, pu_roll_in};
use super::world::Room;
use std::f64::consts::{PI, SQRT_2};

/// botOrbWait.ts:14 ORB_WAIT
pub struct OrbWaitTune {
    pub on: bool,
    pub out: f64,
    pub leave: f64,
}
pub const ORB_WAIT: OrbWaitTune = OrbWaitTune { on: true, out: 0.4, leave: 0.2 };

/// what orbWait does to the target: None keeps it; Some((x, y, slow, direct)) is `{ ...target, x, y, slow }` with
/// `direct` set when Some
pub type OrbChange = Option<(f64, f64, bool, Option<bool>)>;

/// botOrbWait.ts:16 orbWait (target: its x, y; None: no target)
pub fn orb_wait(room: &Room, me: usize, target: Option<(f64, f64)>) -> OrbChange {
    let (tx, ty) = target?;
    let b = room.players[me].body.as_ref()?;
    if !pu_roll_in(room) || !ORB_WAIT.on || room.map.gravity != 0.0 {
        return None;
    }
    let f = orb_at(room, tx, ty)?;
    let st = room.feat.get(f.i).copied();
    let (px, py, vx, vy) = (b.x, b.y, b.vx, b.vy);
    let touch = b.radius + PHYS.powerup_radius;
    let (dx, dy) = (px - f.cx, py - f.cy);
    let d = hypot(dx, dy);
    let inside = d < touch;
    if st.is_some_and(|s| s.s != 0) && !inside {
        return None;
    }
    if inside {
        let w = spot_out(room, f, me, dx, dy, d, touch + ORB_WAIT.leave);
        return Some((w.0, w.1, false, Some(true)));
    }
    let left = match st {
        Some(s) if s.u > room.tick => (s.u - room.tick) as f64,
        _ => f64::INFINITY,
    };
    let gap = max(0.0, d - touch);
    let v_in = if d > 1e-3 { -(vx * dx + vy * dy) / d } else { 0.0 };
    let a = room.phys.accel * SQRT_2;
    let t_in = (max(0.0, v_in * v_in + 2.0 * a * gap).sqrt() - v_in) / a * 60.0;
    if left <= t_in {
        return Some((tx, ty, false, None));
    }
    let w = spot_out(room, f, me, dx, dy, d, touch + ORB_WAIT.out);
    Some((w.0, w.1, true, None))
}

/// botOrbWait.ts:51 orbAt: the orb whose middle is this point
fn orb_at(room: &Room, x: f64, y: f64) -> Option<&Feature> {
    let m = &room.map;
    let k = y.floor() * m.w as f64 + x.floor();
    for &i in by_cell_at(m, k as i64) {
        let f = &m.features[i];
        if f.kind == FeatType::Powerup && f.cx == x && f.cy == y {
            return Some(f);
        }
    }
    m.features.iter().find(|f| f.kind == FeatType::Powerup && f.cx == x && f.cy == y)
}

/// botOrbWait.ts:63 spotOut: a spot r from the orb's middle on our side of it, or the nearest open one round it
fn spot_out(room: &Room, f: &Feature, me: usize, dx: f64, dy: f64, d: f64, r: f64) -> (f64, f64) {
    // (the orb's own layer's view, else ours)
    let m = room.map.layer_view(f.layer.map(|l| l as i64).unwrap_or_else(|| room.players[me].body.as_ref().map_or(0, |b| b.floor) as i64));
    let open = |x: f64, y: f64| {
        let c = tile(m, x.floor() as i64, y.floor() as i64);
        c.is_some() && !is_solid_char(c) && !is_diag_char(c)
    };
    let a0 = if d > 0.05 { atan2(dy, dx) } else { 0.0 };
    for k in 0..16 {
        let a = a0 + (if k & 1 != 0 { 1.0 } else { -1.0 }) * ((k as f64) / 2.0).ceil() * (PI / 8.0);
        let (x, y) = (f.cx + cos(a) * r, f.cy + sin(a) * r);
        if open(x, y) && open(f.cx + cos(a) * (r + PHYS.ball_radius), f.cy + sin(a) * (r + PHYS.ball_radius)) {
            return (x, y);
        }
    }
    (f.cx + cos(a0) * r, f.cy + sin(a0) * r)
}
