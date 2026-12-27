//! botCap.ts: cap races: can an enemy touch a carrier on its straight way to the cap before the carrier caps?
use super::escape::{axis_time, touch_time};
use super::seen::place_vel;
use super::bot::Ctx;
use super::consts::pu_index;
use super::jsnum::{hypot, max};

/// botCap.ts:23 CAP_RACE
pub struct CapRace {
    pub near: f64,
    pub samples: f64,
    pub spare: f64,
    pub reach: f64,
}
pub const CAP_RACE: CapRace = CapRace { near: 10.0, samples: 8.0, spare: 0.12, reach: 0.9 };

/// botCap.ts:26 rollTime: seconds for ball `me` to roll straight from where it is to `d` tiles along (ux, uy)
fn roll_time(cx: &Ctx, me: usize, ux: f64, uy: f64, d: f64) -> f64 {
    let room = cx.room;
    let b = room.players[me].body.as_ref().expect("a body");
    let (vx, vy) = (b.vx, b.vy);
    let p = &room.phys;
    let a = if room.players[me].pu[pu_index("grip").unwrap()] > room.tick { p.grip_accel } else { p.accel };
    axis_time(d, vx * ux + vy * uy, a, max(p.max_speed, hypot(vx, vy)))
}

/// botCap.ts:36 capMargin: the race between carrier `me` and enemy `o` on me's straight way to `cap` (seconds; negative:
/// o gets a touch in first; Infinity when me is already capping)
pub fn cap_margin(cx: &mut Ctx, me: usize, cap: (f64, f64), o: usize) -> f64 {
    let room = cx.room;
    let pb = room.players[me].body.as_ref().expect("a body");
    let (px, py) = (pb.x, pb.y);
    let (dx, dy) = (cap.0 - px, cap.1 - py);
    let d = hypot(dx, dy) - CAP_RACE.reach;
    if d <= 0.0 {
        return f64::INFINITY;
    }
    let (ux, uy) = (dx / (d + CAP_RACE.reach), dy / (d + CAP_RACE.reach));
    let ob = room.players[o].body.as_ref().expect("a body");
    let (qx, qy) = (ob.x, ob.y);
    let ov = place_vel(cx, o);
    let p = &room.phys;
    let oa = if room.players[o].pu[pu_index("grip").unwrap()] > room.tick { p.grip_accel } else { p.accel };
    let mut worst = f64::INFINITY;
    let mut i = 1.0;
    while i <= CAP_RACE.samples {
        let s = (d * i) / CAP_RACE.samples;
        let (x, y) = (px + ux * s, py + uy * s);
        let m = touch_time(qx, qy, ov.0, ov.1, x, y, oa, p.max_speed) - roll_time(cx, me, ux, uy, s);
        if m < worst {
            worst = m;
        }
        i += 1.0;
    }
    worst
}

/// botCap.ts:50 capThreat: can enemy `o` touch carrier `me` before it caps at `cap` going straight in?
pub fn cap_threat(cx: &mut Ctx, me: usize, cap: (f64, f64), o: usize) -> bool {
    cap_margin(cx, me, cap, o) <= CAP_RACE.spare
}
