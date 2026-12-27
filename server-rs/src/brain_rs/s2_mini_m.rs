//! Mini-games, group M, in the Rust brain (M3): Skate rink (src/server/minis/groupM.ts SkateRink), statement for
//! statement. Its bots steer outright (botKeys) round one loop through the park, pressing Boost themselves (botHops:
//! hopKeys and boostKeys leave their keys). The mode's block carries nothing its bots read (Mini.state only), so the
//! mirror is the base's (s2_m3.rs MiniBase: the end hold).
use super::consts::KEY_BOOST;
use super::drive::keys_toward;
use super::jsnum::{hypot, max, min};
use super::world::{Phase, Room};

/// groupM.ts SKATE_ID and the map's id (shared/minis/groupM.ts SKATE_MAP)
pub const SKATE_ID: &str = "skate";

/// groupM.ts LOOP: points (x, y) and the speed (tiles/s) wanted from each to the next
const LOOP: [(f64, f64, f64); 11] = [
    (22.0, 36.5, 12.0),
    (58.0, 36.5, 11.0),
    (60.0, 31.0, 10.0),
    (66.0, 21.0, 10.0),
    (70.0, 15.0, 9.0),
    (64.0, 15.0, 12.0),
    (48.0, 15.0, 12.0),
    (30.0, 15.0, 11.0),
    (20.0, 16.0, 10.0),
    (17.0, 22.0, 11.0),
    (17.0, 30.0, 10.0),
];

/// groupM.ts SEG: each stretch's length (Math.hypot, V8's)
fn seg() -> [f64; 11] {
    let mut s = [0.0; 11];
    for (i, p) in LOOP.iter().enumerate() {
        let q = LOOP[(i + 1) % LOOP.len()];
        s[i] = hypot(q.0 - p.0, q.1 - p.1);
    }
    s
}
/// groupM.ts LAP (reduce from 0, in order)
fn lap(seg: &[f64; 11]) -> f64 {
    seg.iter().fold(0.0, |a, b| a + b)
}

/// groupM.ts loopAt: a point s tiles along the loop from its first point, and the speed wanted there
fn loop_at(s0: f64, seg: &[f64; 11], lap: f64) -> (f64, f64, f64) {
    let mut s = ((s0 % lap) + lap) % lap;
    for i in 0..LOOP.len() {
        if s <= seg[i] || i == LOOP.len() - 1 {
            let (p, q) = (LOOP[i], LOOP[(i + 1) % LOOP.len()]);
            let u = min(1.0, s / seg[i]);
            return (p.0 + (q.0 - p.0) * u, p.1 + (q.1 - p.1) * u, p.2);
        }
        s -= seg[i];
    }
    (LOOP[0].0, LOOP[0].1, LOOP[0].2)
}

/// groupM.ts loopS: how far along the loop (x, y) is: its nearest point
fn loop_s(x: f64, y: f64, seg: &[f64; 11]) -> f64 {
    let (mut best, mut at, mut acc) = (f64::INFINITY, 0.0, 0.0);
    for i in 0..LOOP.len() {
        let (p, q) = (LOOP[i], LOOP[(i + 1) % LOOP.len()]);
        let (dx, dy) = (q.0 - p.0, q.1 - p.1);
        let l2 = dx * dx + dy * dy;
        let u = max(0.0, min(1.0, ((x - p.0) * dx + (y - p.1) * dy) / l2));
        let d = hypot(p.0 + dx * u - x, p.1 + dy * u - y);
        if d < best {
            best = d;
            at = acc + u * seg[i];
        }
        acc += seg[i];
    }
    at
}

/// whether this map's game is Skate rink (modeName: mapDef.mini of a mini-game)
pub fn is_skate(def: &serde_json::Value) -> bool {
    def["mode"].as_str() == Some("mini") && def["mini"].as_str() == Some(SKATE_ID) && !super::w3shared::truthy(&def["goal"])
}

/// SkateRink.botKeys(me) (groupM.ts:72): None is undefined (no body: decide goes on)
pub fn bot_keys(room: &Room, me: usize) -> Option<i64> {
    let p = &room.players[me];
    let b = p.body.as_ref()?;
    if room.phase == Phase::Countdown {
        super::s2_m3::cov(23);
        return Some(0);
    }
    let (sg, lp) = {
        let s = seg();
        (s, lap(&s))
    };
    let (qx, qy, vx, vy) = (b.x, b.y, b.vx, b.vy);
    let sp = hypot(vx, vy);
    // (in the air or on a wall: keep going the way the loop goes, the arena's keys do the rest)
    let s = loop_s(qx, qy, &sg);
    // (a point ahead on the loop, further at speed; a little offset per bot so a pack spreads out)
    let off = ((p.id as i64 * 7) % 5) as f64 * 0.3;
    let (tx, ty, want) = loop_at(s + 3.0 + sp * 0.4 + off, &sg, lp);
    let (dx, dy) = (tx - qx, ty - qy);
    let d = {
        let h = hypot(dx, dy);
        if h == 0.0 || h.is_nan() {
            1.0
        } else {
            h
        }
    };
    let keys = keys_toward(vx, vy, (dx / d) * want, (dy / d) * want, 0.6, f64::INFINITY);
    let along = (vx * dx + vy * dy) / d;
    Some(keys | if along < want - 0.5 { KEY_BOOST } else { 0 })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn loop_ends_meet() {
        let s = seg();
        let l = lap(&s);
        let (x, y, w) = loop_at(0.0, &s, l);
        assert_eq!((x, y, w), (22.0, 36.5, 12.0));
        let (x, y, _) = loop_at(l, &s, l);
        assert_eq!((x, y), (22.0, 36.5));
        assert!(loop_s(22.0, 36.5, &s).abs() < 1e-12);
    }
}
