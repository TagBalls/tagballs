use super::bot_fns::throw_hits_spike;
use super::consts::PHYS;
use super::jsnum::hypot;
use super::world::Room;

/// a bomb's throw at distance d (tiles a second added)
pub fn kick(d: f64) -> f64 {
    if d >= PHYS.bomb_radius {
        0.0
    } else {
        PHYS.bomb_impulse * (1.0 - d / PHYS.bomb_radius)
    }
}

/// BB_LAUNCH: no teammate within 3.5 tiles of the bomb (the blast would throw them about at 13 tiles a second or more)
pub fn launch_ok(room: &Room, me: usize, fi: usize) -> bool {
    let f = &room.map.features[fi];
    let mt = room.players[me].team;
    !room.players.iter().enumerate().any(|(i, p)| {
        i != me && p.team == mt && p.alive && !p.spare && p.body.as_ref().is_some_and(|b| b.floor == f.layer.unwrap_or(0) && hypot(b.x - f.cx, b.y - f.cy) < 3.5)
    })
}

/// BB_HIT: does a bomb at (bx, by) going off with the enemy carrier at c (moving v) help us: a throw of at least 8 tiles
/// a second into a spike, or one leaving them going mostly not their way home (`home` their stand: under 0.3 of their
/// speed after it toward home), or one toward one of our balls (`mates`)
pub fn hit_helps(m: &super::view::ParsedMap, spikes: &[usize], bx: f64, by: f64, c: (f64, f64), v: (f64, f64), home: Option<(f64, f64)>, mates: &[(f64, f64)]) -> bool {
    let d = hypot(c.0 - bx, c.1 - by);
    let k = kick(d);
    if d < 0.05 || k < 8.0 {
        return false;
    }
    let (ux, uy) = ((c.0 - bx) / d, (c.1 - by) / d);
    if throw_hits_spike(m, spikes, c.0, c.1, ux, uy) {
        return true;
    }
    if let Some(h) = home {
        let (hx, hy) = (h.0 - c.0, h.1 - c.1);
        let hl = hypot(hx, hy);
        let (ax, ay) = (v.0 + ux * k, v.1 + uy * k);
        if hl > 2.0 && (ax * hx + ay * hy) / hl < 0.3 * hypot(ax, ay) {
            return true;
        }
    }
    mates.iter().any(|q| {
        let (qx, qy) = (q.0 - c.0, q.1 - c.1);
        let along = qx * ux + qy * uy;
        along > 0.5 && along < 8.0 && (qx * uy - qy * ux).abs() < 2.0
    })
}
