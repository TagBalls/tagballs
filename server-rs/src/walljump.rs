//! Wall jump (shared/wallJump.ts): on by default on a gravity map that isn't a mini-game's or an arena with a ceiling
//! (as Box movement, boxy.rs box_map); a map switches it off with MapDef.wallJump false, a custom game's host with the
//! rule 'wallJump' (0 the map's, 1 on, 2 off). In the air, pressing toward a wall you touch slides you down it no
//! faster than SLIDE; a fresh up within GRACE ticks of the last tick you did kicks you KICK away and up HIGH tiles (held
//! like a jump), the keys toward that wall resting LOCK ticks; a kick needs a wall on the other side from the last kick
//! since landing. Box movement keeps its own (boxy.rs). The Wall Jump powerup (GP_WALL) is a Wall stick with it: hang
//! on the wall you press into, up to STICK_MAX ticks between landings, and kick off any wall. gravity.rs grav_input
//! runs it in physics.ts applyInput's order; the room says it plays it (RoomInfo.wj) so pages predict it.
use super::*;

/// wallJump.ts WALL_JUMP
pub(crate) const SLIDE: f64 = 3.0;
pub(crate) const KICK: f64 = 5.5;
pub(crate) const HIGH: f64 = 2.6;
/// (feel 5 to 7: the grace counts from the last tick touching the wall in the air whatever the keys, gravfeel.rs; feel 8,
/// wall-kick-key: from the last such tick with the key toward the wall, as before feel 5)
pub(crate) const GRACE: i64 = 6;
pub(crate) const FAST: f64 = 3.0;
pub(crate) const LOCK: i64 = 8;
pub(crate) const COOLDOWN: i64 = 12;
pub(crate) const STICK_MAX: i64 = 120;

/// the map's half of wallJumpOn: whether its own setting leaves wall jump on (MapDef.wallJump false switches it off)
pub fn map_on(map: &Value) -> bool {
    map["wallJump"] != Value::Bool(false)
}

/// compare's WJ_OFF=1: the room plays as before wall jump, whatever the map or rules say (a recording made before it;
/// wallJumpLive.ts's switch, globalThis.__TB_WALLJUMP false)
pub static OFF: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// compare's WJ_OLD=1 (or a recording's shapes `wjOld`): the first rule, as wallJumpLive.ts WALL_JUMP_REFRESH off: no
/// jumps back from a wall, and a kick needs the other side's wall or a landing since the last
pub static OLD: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// wall-kick-key's control (gravity feel 8, room-14c): WALL_KICK_KEY_OFF=1 (native), or a test's KICK_KEY_OFF_TRY: a
/// kick on any fresh up within the grace, as feel 5
pub(crate) fn kick_key_off() -> bool {
    #[cfg(test)]
    if KICK_KEY_OFF_TRY.with(|c| c.get()) {
        return true;
    }
    static OFF: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *OFF.get_or_init(|| std::env::var("WALL_KICK_KEY_OFF").as_deref() == Ok("1"))
}
#[cfg(test)]
thread_local! {
    pub(crate) static KICK_KEY_OFF_TRY: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    /// (tests only: the clip page's other reading of wall-kick-key, the key toward the wall on the press tick itself)
    pub(crate) static KICK_AT_PRESS_TRY: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
/// wall-kick-key read as the key on the press tick only (a test's KICK_AT_PRESS_TRY; never in play)
pub(crate) fn kick_at_press() -> bool {
    #[cfg(test)]
    if KICK_AT_PRESS_TRY.with(|c| c.get()) {
        return true;
    }
    false
}
/// wallJumpLive.ts WALL_JUMP_REFRESH: a wall touched in the air (and a kick) gives the jumps back, and the same wall may
/// be kicked off again and again
pub(crate) fn refresh() -> bool {
    !OLD.load(std::sync::atomic::Ordering::Relaxed)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.wallJumpNow (wallJump.ts wallJumpOn): the host's rule in a custom game, else the map's; gravity maps that
    /// can play it only (boxy.rs box_map's: not a mini-game's, not an arena with a ceiling)
    pub fn wall_jump_now(&self) -> bool {
        let Some(g) = self.grav.as_ref() else { return false };
        // (Volleyball and its variants: on, a mini-game's map though it is; the net is a wall to kick off; volley.rs)
        if !(g.box_able || self.volley_wall_jump()) || OFF.load(std::sync::atomic::Ordering::Relaxed) {
            return false;
        }
        let v = if self.is_private { super::rules::value(&self.settings["rules"], "wallJump") } else { 0.0 };
        if v == 1.0 {
            true
        } else if v == 2.0 {
            false
        } else {
            g.wj_map
        }
    }
    /// Room.info's wj (RoomInfo.wj): true when on, missing when off
    pub(crate) fn wall_jump_info(&self, info: &mut Value) {
        if let Some(o) = info.as_object_mut() {
            if self.wall_jump_now() {
                o.insert("wj".into(), Value::Bool(true));
            } else {
                o.shift_remove("wj");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::{base, Room, PHASE_PLAYING};
    use crate::sim::{KEY_RIGHT, KEY_UP};
    use serde_json::{json, Value};

    fn lab() -> (Room, usize) {
        lab_with(json!(null))
    }
    /// the lab with MapDef.wallMat `mat` (null: none)
    pub(super) fn lab_with(mat: Value) -> (Room, usize) {
        let mut rows = vec!["########################".to_string()];
        for y in 1..15 {
            rows.push(format!("#{}#", if y == 13 { format!(".r{}b.", ".".repeat(18)) } else { ".".repeat(22) }));
        }
        rows.push("########################".into());
        let mut map = json!({ "id": "wj-lab", "name": "WJ lab", "author": "test", "mode": "ctf", "gravity": 11, "tiles": rows });
        if !mat.is_null() {
            map["wallMat"] = mat;
        }
        let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        b["players"] = json!([{ "name": "A", "team": 1 }]);
        let mut room = Room::from_map(&map, &b, &[1]).expect("map engine");
        room.is_private = true;
        room.start_countdown();
        room.phase_ends = room.tick + 1;
        for _ in 0..3000 {
            if room.phase == PHASE_PLAYING {
                break;
            }
            room.step();
        }
        room.step();
        assert!(room.wall_jump_now(), "wall jump on in the lab");
        let i = room.players.iter().position(|p| p.name == "A").unwrap();
        (room, i)
    }
    fn place(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
        let h = room.players[i].h;
        room.sim.set_transform(h, x, y, 0.0);
        room.sim.set_velocity(h, vx, vy);
        let p = &mut room.players[i];
        (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
    }
    /// wj.ts run: the ball sent at `speed` toward the right wall (on the floor, or in the air), Right held, Up pressed
    /// `d` ticks after it first touches; its speed (x, y) the tick after the press
    pub(super) fn run(speed: f64, d: i64, air: bool) -> (f64, f64) {
        run_from(speed, d, air, speed * 0.5)
    }
    /// run, sent from `gap` tiles off the wall
    fn run_from(speed: f64, d: i64, air: bool, gap: f64) -> (f64, f64) {
        let (mut room, i) = lab();
        let wall = 23.0;
        if !air {
            place(&mut room, i, 12.0, 14.5, 0.0, 0.0);
            for _ in 0..30 {
                room.players[i].keys = 0;
                room.step();
            }
        }
        let h = room.players[i].h;
        let y0 = if air { 5.0 } else { room.sim.body(h).py };
        place(&mut room, i, wall - 0.475 - gap, y0, speed, 0.0);
        let mut hit: i64 = -1;
        for t in 0..90 {
            let x = room.sim.body(h).px;
            if hit < 0 && wall - x < 0.475 + 0.03 {
                hit = t;
            }
            let k = KEY_RIGHT | if hit >= 0 && t - hit >= d && t - hit < d + 10 { KEY_UP } else { 0 };
            room.players[i].keys = k;
            room.step();
            if hit >= 0 && t - hit == d {
                let b = room.sim.body(h);
                return (b.vx, b.vy);
            }
        }
        assert!(hit >= 0, "no wall touch at {speed}");
        (0.0, 0.0)
    }
    fn kicks(v: (f64, f64)) -> bool {
        v.0 < -3.0
    }

    #[test]
    fn wall_kick_from_the_ground() {
        let table = |air: bool, speed: f64| -> Vec<bool> { [0, 1, 2, 3, 4, 5, 6, 8, 10].iter().map(|&d| kicks(run(speed, d, air))).collect() };
        for air in [true, false] {
            for speed in [2.0, 4.0, 6.25, 9.0] {
                let row: Vec<String> = [0, 2, 4, 6, 8, 10].iter().map(|&d| { let v = run(speed, d, air); format!("d{d}:{}({:.2},{:.2})", if kicks(v) { "KICK" } else { "up" }, v.0, v.1) }).collect();
                eprintln!("{} v{speed} {}", if air { "air   " } else { "ground" }, row.join(" "));
            }
        }
        for speed in [4.0, 6.25, 9.0] {
            let t = table(false, speed);
            assert!(t[1..7].iter().all(|&k| k), "ground v{speed}: d 1 to 6 kick {t:?}");
            assert!(!t[7] && !t[8], "ground v{speed}: d 8 and 10 a plain jump {t:?}");
            let a = table(true, speed);
            assert!(a[1..7].iter().all(|&k| k) && !a[8], "air v{speed}: d 1 to 6 kick, d10 not {a:?}");
        }
        // (controls: a slow walk in, and a ball resting against the wall with Right held)
        for d in [0, 1, 2, 3, 4, 5, 6, 8] {
            assert!(!kicks(run_from(1.5, d, false, 0.3)), "slow walk d{d}: a plain jump");
            let v = run_from(0.0, d, false, 0.0);
            assert!(!kicks(v) && v.1 < -6.0, "resting against the wall d{d}: a plain jump {v:?}");
        }
    }

    /// room-563: the same wall jump plays to the bit after 600 rooms were made and dropped in this thread (more than
    /// tb2.c's 512 world slots), and the process's world count is back where it was. Before, a Room dropped without
    /// its world destroyed kept the world's slot for good; past 512 every new world was made on slot -1 (out of bounds
    /// in tb2.c's tables) and the wall jump stopped kicking.
    #[test]
    fn a_room_plays_the_same_after_600_dropped() {
        use std::hash::{Hash, Hasher};
        let play = || -> u64 {
            let (mut room, i) = lab();
            let h = room.players[i].h;
            let mut hs = std::collections::hash_map::DefaultHasher::new();
            place(&mut room, i, 23.0 - 0.475 - 3.125, 5.0, 6.25, 0.0);
            let mut hit: i64 = -1;
            for t in 0..60 {
                if hit < 0 && 23.0 - room.sim.body(h).px < 0.505 {
                    hit = t;
                }
                room.players[i].keys = KEY_RIGHT | if hit >= 0 && t - hit >= 3 && t - hit < 13 { KEY_UP } else { 0 };
                room.step();
                let b = room.sim.body(h);
                for v in [b.px, b.py, b.vx, b.vy, b.angle, b.w] {
                    v.to_bits().hash(&mut hs);
                }
                room.state_json().to_string().hash(&mut hs);
            }
            assert!(room.grav.as_ref().map_or(0, |g| g.wj_counts[0]) > 0, "the lab's wall jump kicks");
            hs.finish()
        };
        let first = play();
        let worlds = crate::tb2::raw_counts()[0];
        let map = lab().0.map_def().clone();
        let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        b["players"] = json!([{ "name": "A", "team": 1 }]);
        for _ in 0..600 {
            drop(Room::from_map(&map, &b, &[1]).expect("map engine"));
        }
        assert_eq!(crate::tb2::raw_counts()[0], worlds, "every dropped room's world destroyed");
        assert_eq!(play(), first, "the same wall jump after 600 rooms");
    }

    /// run_from in a lab with wallMat `mat`, the ball sent at (speed, vy0), the Wall Jump powerup held when `pu`: its speed
    /// the tick after the press, and the room's wall kicks so far (Grav.wj_counts[0])
    pub(super) fn run_mat(mat: &Value, speed: f64, vy0: f64, d: i64, air: bool, pu: bool) -> (f64, f64, i64) {
        let (mut room, i) = lab_with(mat.clone());
        if pu {
            room.players[i].pu[crate::room::gravity::PU_WALLJUMP] = room.tick + 100_000;
        }
        let wall = 23.0;
        if !air {
            place(&mut room, i, 12.0, 14.5, 0.0, 0.0);
            for _ in 0..30 {
                room.players[i].keys = 0;
                room.step();
            }
        }
        let h = room.players[i].h;
        let y0 = if air { 5.0 } else { room.sim.body(h).py };
        place(&mut room, i, wall - 0.475 - (speed * 0.5).min(2.0), y0, speed, if air { vy0 } else { 0.0 });
        let mut hit: i64 = -1;
        let kicks = |r: &Room| r.grav.as_ref().map_or(0, |g| g.wj_counts[0] as i64);
        for t in 0..90 {
            let x = room.sim.body(h).px;
            if hit < 0 && wall - x < 0.475 + 0.03 {
                hit = t;
            }
            let k = KEY_RIGHT | if hit >= 0 && t - hit >= d && t - hit < d + 10 { KEY_UP } else { 0 };
            room.players[i].keys = k;
            room.step();
            if hit >= 0 && t - hit == d {
                let b = room.sim.body(h);
                return (b.vx, b.vy, kicks(&room));
            }
        }
        assert!(hit >= 0, "no wall touch at {speed}");
        (0.0, 0.0, kicks(&room))
    }
    /// the lab's right wall (x 23) as ice on rows `ys`
    pub(super) fn ice_rows(ys: impl Iterator<Item = i64>) -> Value {
        let mut m = serde_json::Map::new();
        for y in ys {
            m.insert(format!("23,{y}"), json!("ice"));
        }
        Value::Object(m)
    }

    /// wall-ice: an ice wall gives no wall jump at any speed, angle or timing, from the ground or the air, with or without
    /// the Wall Jump powerup (no kick counted, no kick speed); the same runs off the plain lab wall kick (control)
    #[test]
    fn no_wall_jump_off_ice() {
        // (controls first: the plain wall kicks in the same runs, with and without the powerup; the room count stays
        // under the one where a thread's rooms start to play differently)
        assert!(kicks(run(6.25, 3, true)) && kicks(run(6.25, 3, false)));
        let v = run_mat(&Value::Null, 6.25, 0.0, 3, true, true);
        assert!(v.2 > 0 && kicks((v.0, v.1)), "plain wall with the powerup kicks {v:?}");
        let ice = ice_rows(1..15);
        let mut n = 0;
        for air in [true, false] {
            for &speed in &[2.0, 4.0, 6.25, 9.0, 12.0] {
                for &vy0 in if air { &[-4.0, 0.0, 3.0][..] } else { &[0.0][..] } {
                    for d in [0, 1, 2, 3, 4, 6, 8, 10] {
                        for pu in [false, true] {
                            let v = run_mat(&ice, speed, vy0, d, air, pu);
                            assert!(v.2 == 0 && !kicks((v.0, v.1)), "ice: air {air} v{speed} vy{vy0} d{d} pu {pu}: {v:?}");
                            n += 1;
                        }
                    }
                }
            }
        }
        eprintln!("no_wall_jump_off_ice: {n} runs, no kick");
    }

    /// wall-ice: ice on the rows above and below leaves the plain wall right beside it exactly as before (every run of
    /// the feel table, the same speeds to the last bit)
    #[test]
    fn plain_wall_beside_ice_unchanged() {
        let part = ice_rows((1..4).chain(9..13));
        for air in [true, false] {
            for &speed in &[2.0, 4.0, 6.25, 9.0] {
                for d in [0, 1, 2, 3, 4, 5, 6, 8, 10] {
                    let a = run_mat(&Value::Null, speed, 0.0, d, air, false);
                    let b = run_mat(&part, speed, 0.0, d, air, false);
                    assert!(a.0.to_bits() == b.0.to_bits() && a.1.to_bits() == b.1.to_bits() && a.2 == b.2, "air {air} v{speed} d{d}: {a:?} vs {b:?}");
                }
            }
        }
        assert!(run_mat(&part, 6.25, 0.0, 3, true, false).2 > 0, "the plain rows still kick");
    }
}

/// wall-ice's lava half: a lava wall is a yellow spike block (£) whose MapDef.wallMat is 'lava', a look the room never
/// reads (room.rs mats: £ is no wall tile, so code 0), so it pops exactly as the spike block does on every side and
/// corner, with the same death and respawn
#[cfg(test)]
mod lava_tests {
    use super::super::{base, Room, PHASE_PLAYING};
    use serde_json::{json, Value};

    /// a gravity map with a £ block at (12, 7) in the air, a checkpoint on the floor; lava when `lava`
    fn room(lava: bool) -> (Room, usize) {
        let mut rows = vec!["########################".to_string()];
        for y in 1..15 {
            let mut r: Vec<char> = format!("#{}#", ".".repeat(22)).chars().collect();
            if y == 7 {
                r[12] = '£';
            }
            if y == 14 {
                r[2] = 'r';
                r[5] = 'c';
                r[21] = 'b';
            }
            rows.push(r.into_iter().collect());
        }
        rows.push("########################".into());
        let mut map = json!({ "id": "lava-lab", "name": "Lava lab", "author": "test", "mode": "ctf", "gravity": 11, "tiles": rows });
        if lava {
            map["wallMat"] = json!({ "12,7": "lava" });
        }
        let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        b["players"] = json!([{ "name": "A", "team": 1 }]);
        let mut room = Room::from_map(&map, &b, &[1]).expect("map engine");
        room.is_private = true;
        room.start_countdown();
        room.phase_ends = room.tick + 1;
        for _ in 0..3000 {
            if room.phase == PHASE_PLAYING {
                break;
            }
            room.step();
        }
        room.step();
        let i = room.players.iter().position(|p| p.name == "A").unwrap();
        (room, i)
    }
    /// the ball put at (x, y), still; then `n` ticks: (alive, x, y) each tick
    fn trace(lava: bool, x: f64, y: f64, n: usize) -> Vec<(bool, u64, u64)> {
        let (mut room, i) = room(lava);
        // (via the checkpoint first, so a respawn there is part of the trace)
        let h = room.players[i].h;
        room.sim.set_transform(h, 5.5, 14.5, 0.0);
        room.sim.set_velocity(h, 0.0, 0.0);
        for _ in 0..20 {
            room.players[i].keys = 0;
            room.step();
        }
        let h = room.players[i].h;
        room.sim.set_transform(h, x, y, 0.0);
        room.sim.set_velocity(h, 0.0, 0.0);
        let p = &mut room.players[i];
        (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, 0.0, 0.0);
        let mut out = vec![];
        for _ in 0..n {
            room.players[i].keys = 0;
            room.step();
            let p = &room.players[i];
            let b = if p.h >= 0 { room.sim.body(p.h) } else { room.sim.body(h) };
            out.push((p.alive, b.px.to_bits(), b.py.to_bits()));
        }
        out
    }
    /// the eight places touching the block: four sides (a hair off each face) and four corners (r + 0.03 off each corner
    /// along its diagonal, inside the spike reach of r + 0.06)
    fn touches() -> Vec<(&'static str, f64, f64)> {
        let (r, e) = (0.475, 0.01);
        let k = (r + 0.03) / std::f64::consts::SQRT_2;
        vec![("top", 12.5, 7.0 - r - e), ("bottom", 12.5, 8.0 + r + e), ("left", 12.0 - r - e, 7.5), ("right", 13.0 + r + e, 7.5), ("top-left", 12.0 - k, 7.0 - k), ("top-right", 13.0 + k, 7.0 - k), ("bottom-left", 12.0 - k, 8.0 + k), ("bottom-right", 13.0 + k, 8.0 + k)]
    }

    /// lava pops on the first tick of contact from every side and corner, as the spike block does
    #[test]
    fn lava_kills_on_first_contact_every_side() {
        for (name, x, y) in touches() {
            let t = trace(true, x, y, 1);
            assert!(!t[0].0, "lava {name}: popped on the first tick");
            let s = trace(false, x, y, 1);
            assert!(!s[0].0, "spike block {name}: popped on the first tick (control)");
        }
        // (control: a ball a tile off any side lives)
        assert!(trace(true, 12.5, 5.0, 1)[0].0 && trace(true, 10.0, 7.5, 1)[0].0);
    }

    /// a lava death and its respawn (at the checkpoint touched) are the spike block's to the last bit, 300 ticks each,
    /// from all eight touches
    #[test]
    fn lava_death_and_respawn_same_as_spike_block() {
        for (name, x, y) in touches() {
            let a = trace(true, x, y, 300);
            let b = trace(false, x, y, 300);
            assert_eq!(a, b, "lava {name}: the same death and respawn as the spike block");
            assert!(a.iter().any(|s| !s.0) && a.last().unwrap().0, "lava {name}: popped, then back");
        }
    }
}

#[cfg(test)]
pub(crate) mod feel5_tests {
    use super::super::{base, Room, PHASE_PLAYING};
    use crate::sim::{KEY_LEFT, KEY_RIGHT, KEY_UP};
    use serde_json::{json, Value};

    const R: f64 = 0.475;
    /// the keys a run holds: into the wall, none, away from it
    const MODES: [&str; 3] = ["in", "none", "away"];

    fn room_of(rows: Vec<String>, feel: u32, mat: &Value) -> (Room, usize) {
        let mut map = json!({ "id": "wj5-lab", "name": "WJ5 lab", "author": "test", "mode": "ctf", "gravity": 11, "tiles": rows });
        if !mat.is_null() {
            map["wallMat"] = mat.clone();
        }
        let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        b["players"] = json!([{ "name": "A", "team": 1 }]);
        b["phys"]["gravityFeel"] = feel.into();
        let mut room = Room::from_map(&map, &b, &[1]).expect("map engine");
        room.is_private = true;
        room.start_countdown();
        room.phase_ends = room.tick + 1;
        for _ in 0..3000 {
            if room.phase == PHASE_PLAYING {
                break;
            }
            room.step();
        }
        room.step();
        assert!(room.wall_jump_now());
        let i = room.players.iter().position(|p| p.name == "A").unwrap();
        (room, i)
    }
    /// a w by h box, walls all round, the spawns on the floor at the left; `col` puts tile `c` down column x (rows 1 to
    /// h - 2)
    fn rows(w: usize, h: usize, col: Option<(usize, char)>) -> Vec<String> {
        let mut g: Vec<Vec<char>> = (0..h).map(|y| (0..w).map(|x| if y == 0 || y == h - 1 || x == 0 || x == w - 1 { '#' } else { '.' }).collect()).collect();
        g[h - 2][1] = 'r';
        g[h - 2][2] = 'b';
        if let Some((x, c)) = col {
            for row in g.iter_mut().take(h - 1).skip(1) {
                row[x] = c;
            }
        }
        g.into_iter().map(|r| r.into_iter().collect()).collect()
    }
    pub(crate) fn place(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
        let h = room.players[i].h;
        room.sim.set_transform(h, x, y, 0.0);
        room.sim.set_velocity(h, vx, vy);
        room.sim.set_angular_velocity(h, 0.0);
        let p = &mut room.players[i];
        (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
    }
    pub(crate) fn kicks(r: &Room) -> u64 {
        r.grav.as_ref().map_or(0, |g| g.wj_counts[0] + g.counts[2])
    }
    /// a wall in the lab: plain, ice (wallMat), sticky (&) or slick ($)
    pub(crate) fn wall_lab(feel: u32, surf: &str) -> (Room, usize) {
        let (w, h) = (30, 40);
        match surf {
            "ice" => {
                let mut m = serde_json::Map::new();
                for y in 1..h - 1 {
                    m.insert(format!("{},{y}", w - 1), json!("ice"));
                }
                room_of(rows(w, h, None), feel, &Value::Object(m))
            }
            "sticky" => room_of(rows(w, h, Some((w - 2, '&'))), feel, &Value::Null),
            "slick" => room_of(rows(w, h, Some((w - 2, '$'))), feel, &Value::Null),
            _ => room_of(rows(w, h, None), feel, &Value::Null),
        }
    }

    #[derive(Debug, Clone, Copy, Default)]
    pub(crate) struct Out {
        pub kick: bool,
        /// ticks since the last tick touching the wall, at the press
        pub age: i64,
        pub vx: f64,
        pub vy: f64,
        /// height gained after the press (tiles), distance from the wall 8 and 30 ticks after
        pub rise: f64,
        pub out8: f64,
        pub out30: f64,
    }

    /// a ball sent at the right wall at (v, vy0) from 0.25 tiles off it, in the air (y 20) or rolling on the floor,
    /// holding MODES[mode] all along; Up pressed `d` ticks after the first tick that sees the touch, held 15 ticks
    pub(crate) fn run_wall(feel: u32, surf: &str, mode: usize, v: f64, vy0: f64, d: i64, ground: bool) -> Out {
        let (mut room, i) = wall_lab(feel, surf);
        let face = if surf == "sticky" || surf == "slick" { 28.0 } else { 29.0 };
        let h = room.players[i].h;
        let floor_y = 39.0 - R;
        if ground {
            place(&mut room, i, face - 6.0, floor_y, 0.0, 0.0);
            for _ in 0..30 {
                room.players[i].keys = 0;
                room.step();
            }
        }
        let y0 = if ground { room.sim.body(h).py } else { 20.0 };
        place(&mut room, i, face - R - 0.25, y0, v, if ground { 0.0 } else { vy0 });
        let key = [KEY_RIGHT, 0, KEY_LEFT][mode];
        let (mut first, mut last) = (-1i64, -1i64);
        let mut press = -1i64;
        let mut out = Out::default();
        let mut y_at = 0.0;
        let mut miny = f64::MAX;
        for t in 0..200i64 {
            if first >= 0 && press < 0 && t == first + 1 + d {
                press = t;
                y_at = room.sim.body(h).py;
                out.age = t - last - 1;
            }
            let up = press >= 0 && t < press + 15;
            let k0 = kicks(&room);
            room.players[i].keys = key | if up { KEY_UP } else { 0 };
            room.step();
            let b = room.sim.body(h);
            if room.wall_side_of(h) > 0.0 || face - b.px < R + 0.01 {
                if first < 0 {
                    first = t;
                }
                last = t;
            }
            if t == press {
                out.kick = kicks(&room) > k0;
                (out.vx, out.vy) = (b.vx, b.vy);
            }
            if press >= 0 && t >= press {
                miny = miny.min(b.py);
                if t == press + 8 {
                    out.out8 = face - R - b.px;
                }
                if t == press + 30 {
                    out.out30 = face - R - b.px;
                }
                if t > press + 120 {
                    break;
                }
            }
        }
        if first < 0 {
            // (it never reached the wall: the key away stopped it)
            return Out { age: -1, ..Out::default() };
        }
        out.rise = y_at - miny;
        out
    }

    /// a chimney `inner` tiles wide (walls at x 0 and inner + 1), 80 tall, ice walls when `ice`; from the floor at its
    /// left wall: a ground jump with Right held, then a kick at each wall `d` ticks after the touch is seen, keys by
    /// `style`: 0 toward the wall it is going to, 1 none once the first wall is reached, 2 into the wall just kicked off
    /// for 12 ticks, then toward the other. Ticks to gain 10 and 20 tiles (-1: never), kicks, best height in 1500 ticks
    pub(crate) fn climb(feel: u32, inner: usize, style: usize, d: i64, ice: bool) -> (i64, i64, u64, f64) {
        let (w, hh) = (inner + 2, 80);
        let mut m = serde_json::Map::new();
        if ice {
            for y in 1..hh - 1 {
                m.insert(format!("0,{y}"), json!("ice"));
                m.insert(format!("{},{y}", w - 1), json!("ice"));
            }
        }
        let mut g = rows(w, hh, None);
        // (the spawns in the shaft's floor row are fine: one ball)
        g[hh - 2] = format!("#{}#", if inner >= 2 { format!("rb{}", ".".repeat(inner - 2)) } else { "r".into() });
        let (mut room, i) = room_of(g, feel, &if ice { Value::Object(m) } else { Value::Null });
        let h = room.players[i].h;
        let y0 = hh as f64 - 1.0 - R;
        place(&mut room, i, 1.0 + R + 0.01, y0, 0.0, 0.0);
        for _ in 0..20 {
            room.players[i].keys = 0;
            room.step();
        }
        let y0 = room.sim.body(h).py;
        let k0 = kicks(&room);
        let right = w as f64 - 1.0;
        // (the wall it is going to: 1 right, -1 left)
        let mut target = 1.0;
        let mut kicked_off = 0.0;
        let mut seen = -1i64;
        let mut press = 0i64;
        let mut up_until = 12i64;
        let (mut t10, mut t20) = (-1i64, -1i64);
        let mut best = 0.0f64;
        let mut reached = false;
        for t in 0..1500i64 {
            let b = room.sim.body(h);
            let touching = if target > 0.0 { right - b.px < R + 0.01 } else { b.px - 1.0 < R + 0.01 };
            if touching && seen < 0 && t > press + 12 {
                seen = t;
                reached = true;
            }
            let mut up = t < up_until;
            if seen >= 0 && t >= seen + 1 + d {
                if up {
                    // (a fresh press: let go a tick first)
                    up_until = t;
                    up = false;
                } else {
                    press = t;
                    up_until = t + 12;
                    up = true;
                    kicked_off = target;
                    target = -target;
                    seen = -1;
                }
            }
            let toward = if target > 0.0 { KEY_RIGHT } else { KEY_LEFT };
            let into_old = if kicked_off > 0.0 { KEY_RIGHT } else { KEY_LEFT };
            let side = match style {
                0 => toward,
                1 => if reached { 0 } else { toward },
                _ => if kicked_off != 0.0 && t < press + 12 { into_old } else { toward },
            };
            room.players[i].keys = side | if up { KEY_UP } else { 0 };
            room.step();
            let gain = y0 - room.sim.body(h).py;
            best = best.max(gain);
            if t10 < 0 && gain >= 10.0 {
                t10 = t;
            }
            if t20 < 0 && gain >= 20.0 {
                t20 = t;
            }
        }
        (t10, t20, kicks(&room) - k0, best)
    }

    /// one wall, Right held: Up pressed `d` ticks after each touch is seen (a fresh press each time), the best height
    /// over the start in 1200 ticks and the kicks: whether one wall climbs for ever
    pub(crate) fn one_wall(feel: u32, d: i64) -> (f64, u64) {
        let (mut room, i) = room_of(rows(12, 80, None), feel, &Value::Null);
        let h = room.players[i].h;
        let face = 11.0;
        place(&mut room, i, face - R - 0.01, 79.0 - R, 0.0, 0.0);
        for _ in 0..20 {
            room.players[i].keys = KEY_RIGHT;
            room.step();
        }
        let y0 = room.sim.body(h).py;
        let k0 = kicks(&room);
        let mut seen = -1i64;
        let mut up_until = 12i64;
        let mut best = 0.0f64;
        for t in 0..1200i64 {
            let b = room.sim.body(h);
            if face - b.px < R + 0.01 && seen < 0 && t >= up_until + 1 {
                seen = t;
            }
            let mut up = t < up_until;
            if seen >= 0 && t >= seen + 1 + d && !up {
                up_until = t + 12;
                up = true;
                seen = -1;
            }
            room.players[i].keys = KEY_RIGHT | if up { KEY_UP } else { 0 };
            room.step();
            best = best.max(y0 - room.sim.body(h).py);
        }
        (best, kicks(&room) - k0)
    }

    fn f2(v: f64) -> String {
        format!("{v:.2}")
    }

    /// feel 5: in the air, a wall touched 0 to 5 ticks before a fresh up kicks the same whatever the keys: the same speed
    /// after (to the bit) and the same height, from slow and fast arrivals, rising or falling; 6 or more ticks after the
    /// last touch, no kick for any. Feel 4 (the control): no key and the key away never kicked; the key in did.
    #[test]
    fn wj5_same_kick_whatever_the_keys() {
        for &v in &[3.0, 6.25] {
            for &vy0 in &[-4.0, 0.0, 6.0] {
                for d in [1i64, 2, 3, 4, 5, 6, 8, 10, 12] {
                    let o: Vec<Out> = (0..3).map(|m| run_wall(5, "plain", m, v, vy0, d, false)).collect();
                    for m in 0..3 {
                        let x = o[m];
                        assert_eq!(x.kick, x.age <= 5, "feel 5 {} v{v} vy{vy0} d{d}: kick iff touched within GRACE {x:?}", MODES[m]);
                        if x.kick {
                            assert!((x.vx + 5.49).abs() < 0.01, "{x:?}");
                        }
                    }
                    if o[0].kick && o[1].kick && o[2].kick {
                        assert!(o[0].vx.to_bits() == o[1].vx.to_bits() && o[0].vy.to_bits() == o[1].vy.to_bits() && o[0].vx.to_bits() == o[2].vx.to_bits() && o[0].vy.to_bits() == o[2].vy.to_bits(), "v{v} vy{vy0} d{d}: {o:?}");
                        assert!((o[0].rise - o[1].rise).abs() < 1e-9 && (o[0].rise - o[2].rise).abs() < 1e-9, "v{v} vy{vy0} d{d}: {o:?}");
                    }
                }
                // (the control)
                let (inn, none, away) = (run_wall(4, "plain", 0, v, vy0, 3, false), run_wall(4, "plain", 1, v, vy0, 3, false), run_wall(4, "plain", 2, v, vy0, 3, false));
                assert!(inn.kick && !none.kick && !away.kick, "feel 4 v{v} vy{vy0}: {inn:?} {none:?} {away:?}");
            }
        }
    }

    /// feel 5 keeps the key-in wall jump to the bit (every d of the air and ground tables), and climbs a chimney with the
    /// keys toward each wall at the same pace or faster; with no keys at all it now climbs 3 and 4 wide chimneys (feel 4:
    /// never). Ice walls: no kick in any chimney climb. One wall: no higher than before (no climb for ever)
    #[test]
    fn wj5_keeps_the_key_in_jump_and_the_climb() {
        for ground in [false, true] {
            for &v in &[1.0, 3.0, 6.25] {
                for d in [0i64, 1, 2, 3, 4, 6, 8, 10] {
                    let (a, b) = (run_wall(4, "plain", 0, v, 0.0, d, ground), run_wall(5, "plain", 0, v, 0.0, d, ground));
                    assert!(a.kick == b.kick && a.vx.to_bits() == b.vx.to_bits() && a.vy.to_bits() == b.vy.to_bits() && a.out30.to_bits() == b.out30.to_bits(), "key in, ground {ground} v{v} d{d}: {a:?} vs {b:?}");
                }
            }
        }
        for inner in [2usize, 3, 4] {
            for d in [1i64, 2, 3, 4] {
                let (a, b) = (climb(4, inner, 0, d, false), climb(5, inner, 0, d, false));
                assert!(b.1 > 0 && b.1 <= a.1, "chimney w{inner} d{d}: feel 4 {a:?}, feel 5 {b:?}");
                assert_eq!(climb(5, inner, 0, d, true).2, 0, "ice chimney w{inner} d{d}: no kick");
                assert_eq!(climb(5, inner, 1, d, true).2, 0, "ice chimney w{inner} d{d}, no keys: no kick");
            }
        }
        for inner in [3usize, 4] {
            for d in [1i64, 2, 3] {
                assert!(climb(4, inner, 1, d, false).1 < 0, "feel 4: no keys never climbs w{inner}");
                assert!(climb(5, inner, 1, d, false).1 > 0, "feel 5: no keys climbs w{inner} d{d}");
            }
        }
        for d in [0i64, 2, 4, 8] {
            let (a, b) = (one_wall(4, d), one_wall(5, d));
            assert!(a.0.to_bits() == b.0.to_bits() && b.0 < 5.0, "one wall d{d}: {a:?} {b:?}");
        }
    }

    /// the page's predictor (predict.rs Pred told the room's gf) plays a no-key chimney climb exactly as the room; told
    /// 4 by a feel 5 room (a control) it parts
    #[test]
    fn wj5_predictor_same() {
        let run = |rf: u32, pf: u32| -> f64 {
            let g = { let mut g = rows(5, 40, None); g[38] = "#rb.#".into(); g };
            let map = json!({ "id": "wj5-lab", "name": "WJ5 lab", "author": "test", "mode": "ctf", "gravity": 11, "tiles": g.clone() });
            let (mut room, i) = room_of(g, rf, &Value::Null);
            let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
            b["phys"]["gravityFeel"] = pf.into();
            let mut pred = super::super::predict::Pred::open(&map, &b);
            let id = room.players[i].id;
            pred.ball(id, 1);
            place(&mut room, i, 1.6, 30.0, 6.0, 0.0);
            room.players[i].keys = 0;
            room.step();
            let rb = room.sim.body(room.players[i].h);
            pred.set(id, true, rb.px, rb.py, rb.angle, rb.vx, rb.vy, rb.w);
            // (the page's own ball: its JumpState as the room's)
            pred.grav_mode(true, true);
            let pi = pred.room.players.iter().position(|p| p.id == id).unwrap();
            pred.room.players[pi].gj.jump = room.players[i].gj.jump.clone();
            let mut worst = 0.0f64;
            for t in 0..240u32 {
                // (no side key at all: a fresh up every 16 ticks)
                let k = if t % 16 < 8 { KEY_UP } else { 0 };
                room.players[i].keys = k;
                room.step();
                let s = room.sim.body(room.players[i].h);
                pred.keys(id, k, 1 << 8);
                pred.step(room.tick, PHASE_PLAYING);
                let h = pred.room.players.iter().find(|p| p.id == id).unwrap().h;
                let q = pred.room.sim.body(h);
                worst = worst.max((q.px - s.px).abs().max((q.py - s.py).abs()));
            }
            worst
        };
        let (same, old) = (run(5, 5), run(5, 4));
        println!("WJ5 predictor: worst gap feel 5 both {same}, told 4 by a feel 5 room {old}");
        assert!(same < 1e-6 && old > 0.05, "{same} {old}");
    }

    /// the tables (printed; `--ignored`)
    #[test]
    #[ignore]
    fn wj5_measure() {
        let ds: [i64; 10] = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12];
        for feel in [4u32, 5] {
            for surf in ["plain", "ice", "sticky", "slick"] {
                for ground in [false, true] {
                    for mode in 0..3 {
                        for &v in &[1.0, 3.0, 6.25] {
                            for &vy0 in if ground { &[0.0][..] } else { &[-4.0, 0.0, 3.0, 6.0][..] } {
                                let os: Vec<Out> = ds.iter().map(|&d| run_wall(feel, surf, mode, v, vy0, d, ground)).collect();
                                let pat: String = os.iter().map(|o| if o.age < 0 { 'x' } else if o.kick { 'K' } else { '.' }).collect();
                                let ks: Vec<&Out> = os.iter().filter(|o| o.kick).collect();
                                let n = ks.len().max(1) as f64;
                                let avg = |g: &dyn Fn(&Out) -> f64| ks.iter().map(|o| g(o)).sum::<f64>() / n;
                                let o3 = os[3];
                                println!(
                                    "WJ5 feel{feel} {surf:6} {} {:4} v{v:<4} vy{vy0:<4} kicks {pat} ages {} | d3: kick {} vx {} vy {} rise {} out8 {} out30 {} | kicked avg: vx {} vy {} rise {} out8 {} out30 {}",
                                    if ground { "ground" } else { "air   " }, MODES[mode],
                                    os.iter().map(|o| o.age.to_string()).collect::<Vec<_>>().join(","),
                                    o3.kick, f2(o3.vx), f2(o3.vy), f2(o3.rise), f2(o3.out8), f2(o3.out30),
                                    f2(avg(&|o| o.vx)), f2(avg(&|o| o.vy)), f2(avg(&|o| o.rise)), f2(avg(&|o| o.out8)), f2(avg(&|o| o.out30))
                                );
                            }
                        }
                    }
                }
            }
            for inner in [2usize, 3, 4] {
                for style in 0..3 {
                    for d in [0i64, 1, 2, 3, 4, 6] {
                        for ice in [false, true] {
                            let (t10, t20, k, best) = climb(feel, inner, style, d, ice);
                            println!("WJ5 feel{feel} chimney w{inner} {} d{d} {}: t10 {t10} t20 {t20} s/10 {} kicks {k} best {}", ["toward", "none", "into-12"][style], if ice { "ice" } else { "plain" }, if t10 >= 0 && t20 >= 0 { f2((t20 - t10) as f64 / 60.0) } else { "-".into() }, f2(best));
                        }
                    }
                }
            }
            for d in [0i64, 1, 2, 3, 4, 6, 8] {
                let (best, k) = one_wall(feel, d);
                println!("WJ5 feel{feel} one-wall d{d}: best {} kicks {k}", f2(best));
            }
        }
    }
}
