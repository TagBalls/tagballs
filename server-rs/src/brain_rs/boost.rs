//! botBoost.ts: bots and Boost (shared/boost.ts): Regular and up hold the Boost key chasing an enemy carrier they're
//! closing on, or carrying with a clear lane ahead; never toward a wall, spike or gate close ahead.
use super::consts::{KEY_BOOST, KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP};
use super::jsnum::hypot;
use super::view::FeatType;
use super::w3shared::{tile, boost_on, by_cell_at, is_solid_char};
use super::world::Room;

/// botBoost.ts:13 laneClear: is the way (ux, uy) from (x, y) clear for `far` tiles: no wall, spike, gate or bomb
pub fn lane_clear(room: &Room, x: f64, y: f64, ux: f64, uy: f64, far: f64) -> bool {
    let m = &room.map;
    let mut d = 0.6;
    while d <= far {
        let (cx, cy) = ((x + ux * d).floor(), (y + uy * d).floor());
        let c = tile(m, cx as i64, cy as i64);
        if c.is_none() || is_solid_char(c) {
            return false;
        }
        for &i in by_cell_at(m, (cy * m.w as f64 + cx) as i64) {
            let t = m.features[i].kind;
            if t == FeatType::Spike || t == FeatType::Gate || t == FeatType::Bomb {
                return false;
            }
        }
        d += 0.5;
    }
    true
}

/// botBoost.ts:28 keysWay: the way the keys steer (a unit vector), or None
pub fn keys_way(keys: i64) -> Option<(f64, f64)> {
    let x = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
    let y = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
    if x == 0.0 && y == 0.0 {
        return None;
    }
    let l = hypot(x, y);
    Some((x / l, y / l))
}

/// botBoost.ts:35 boostKeys: `tactics` is me.bot.skill(room).tactics and `meter` boostOf(me.body).m (the brain's copy
/// never spends it: BOOST.start, 66). (room.mode?.botHops: no mode in a flag game.)
pub fn boost_keys(room: &Room, me: usize, keys: i64, tactics: f64, meter: f64) -> i64 {
    let pl = &room.players[me];
    let Some(b) = pl.body.as_ref() else { return keys };
    if !pl.alive {
        return keys;
    }
    if !boost_on(room) {
        return keys & !KEY_BOOST;
    }
    let keys = keys & !KEY_BOOST;
    if pl.air_z > 0.0 || meter <= 0.0 || tactics < 1.0 {
        return keys;
    }
    let Some(way) = keys_way(keys) else { return keys };
    let (qx, qy, vx, vy) = (b.x, b.y, b.vx, b.vy);
    let sp = hypot(vx, vy);
    if sp < 2.5 || (vx * way.0 + vy * way.1) / sp < 0.8 {
        return keys;
    }
    if !lane_clear(room, qx, qy, way.0, way.1, 3.5) {
        return keys;
    }
    if pl.carrying >= 0 {
        for o in &room.players {
            let Some(ob) = o.body.as_ref() else { continue };
            if o.team == pl.team || !o.alive {
                continue;
            }
            let (dx, dy) = (ob.x - qx, ob.y - qy);
            let d = hypot(dx, dy);
            let dd = if d == 0.0 || d.is_nan() { 1.0 } else { d };
            if d < 6.0 && (dx * way.0 + dy * way.1) / dd > 0.5 {
                return keys;
            }
        }
        return keys | KEY_BOOST;
    }
    for o in &room.players {
        let Some(ob) = o.body.as_ref() else { continue };
        if o.team == pl.team || o.carrying < 0 || !o.alive {
            continue;
        }
        let (dx, dy) = (ob.x - qx, ob.y - qy);
        let d = hypot(dx, dy);
        if d < 12.0 && d > 1.2 && (dx * way.0 + dy * way.1) / d > 0.85 {
            return keys | KEY_BOOST;
        }
    }
    keys
}
