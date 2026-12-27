//! The physics sets (constants.ts PHYS and PHYS_CLASSIC; rules.ts 'physics', physicsBase): a room plays Classic (the
//! default, every public game) unless a custom game's host picks TagBalls. The base recording's `phys` is a public
//! room's, so Classic; the TagBalls set is that with PHYS's own value for each key PHYS_CLASSIC changes (TAGBALLS,
//! checked against constants.ts below). Where the room branches on the set:
//! - a pop's shove (room.ts pop): Classic (popAll) shoves every ball near every pop; TagBalls only a flag carrier's pop,
//!   after the drop's books and before a neutral flag goes to the popper;
//! - a tag's push on the popper (touch's tag()): Classic poostTagOrder, TagBalls physics.ts poost (not off a carrier,
//!   whose pop already shoved everyone);
//! - a boost (physics.ts boosted): Classic sets a speed (boostTo), TagBalls adds boostImpulse up to a cap;
//! - the radii of boosts and portals, Juke Juice on a team tile, a portal exit's shove (none in TagBalls): Phys fields;
//! - a black hole's pull (holes.rs Law: ex.P, retuned at setRules), white holes TagBalls' in both.
//! The set is chosen at setRules (rules.rs rules_retune) and kept across map changes, as room.ts this.phys is.
use super::*;
use serde_json::Value;

/// constants.ts PHYS's value of every key PHYS_CLASSIC sets (holeRadius and holePop are the same in both)
pub const TAGBALLS: [(&str, f64); 14] = [
    ("boostTo", 0.0),
    ("boostRadius", 0.32),
    ("gripSpeedTileAccel", 5.55),
    ("portalRadius", 0.2),
    ("popRadius", 2.2),
    ("popImpulse", 6.0),
    ("popAll", 0.0),
    ("portalShoveRadius", 0.0),
    ("portalShoveImpulse", 0.0),
    ("holeRadius", 3.5),
    ("holePull", 14.0),
    ("holeLaw", 0.0),
    ("holePop", 1.0),
    ("holeNear", 0.6),
];

/// rules.ts physicsName(rules) === 'TagBalls'
pub fn tagballs(rules: &Value) -> bool {
    super::rules::on(rules, "physics")
}

/// rules.ts physicsBase: the base's phys (Classic), or with PHYS's values over it for the TagBalls set
pub fn base_for(base_phys: &Value, rules: &Value) -> Value {
    let mut ph = base_phys.clone();
    if tagballs(rules) {
        for (k, v) in TAGBALLS {
            ph[k] = crate::objects::jnum(v);
        }
    }
    ph
}

/// physics.ts poost: the push a ball at (px, py) moving (vx, vy) gets from a ball popping at (x, y); None out of reach
pub fn poost(px: f64, py: f64, vx: f64, vy: f64, x: f64, y: f64, radius: f64, impulse: f64) -> Option<(f64, f64)> {
    let (dx, dy) = (px - x, py - y);
    let d = js_hypot(dx, dy);
    if d > radius {
        return None;
    }
    let k = impulse * (1.0 - d / radius);
    let nx = if d > 1e-4 { dx / d } else { 0.0 };
    let ny = if d > 1e-4 { dy / d } else { -1.0 };
    Some((vx + nx * k, vy + ny * k))
}

/// physics.ts boosted's TagBalls half (boostTo 0): it adds boostImpulse along (ux, uy) up to a cap: top speed (or
/// team-tile speed carried in) plus one boost, so back-to-back boosts don't stack; on (or just off) your team's tiles
/// a set share more (SUPER_BOOST, mul 1.4) unless super boosts are off
#[allow(clippy::too_many_arguments)]
pub fn boosted_add(vx: f64, vy: f64, ux: f64, uy: f64, team_tile: bool, max_speed: f64, speed_tile_max: f64, impulse: f64, super_boost: bool) -> (f64, f64) {
    let along = vx * ux + vy * uy;
    let tile_top = if super_boost { speed_tile_max } else { max_speed };
    let carried = if along > tile_top + 0.5 { max_speed } else { max_speed.max(along.min(tile_top + 0.5)) };
    let bonus = if team_tile && super_boost { (max_speed + impulse) * (1.4 - 1.0) } else { 0.0 };
    let cap = (if team_tile && super_boost { speed_tile_max } else { 0.0 }).max(carried) + impulse + bonus;
    let add = 0.0f64.max((impulse + bonus).min(cap - along));
    (vx + ux * add, vy + uy * add)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the room's set before the sliders (physicsBase): what rules_retune scales and the holes pull by
    pub(crate) fn phys_base(&self) -> Value {
        let r = if self.is_private { self.settings["rules"].clone() } else { Value::Null };
        base_for(&self.next.base["phys"], &r)
    }
    /// touch's tag() for the TagBalls set: the popper's poost off the ball it popped (physics.ts poost)
    pub(crate) fn poost_off(&mut self, by: usize, v: usize) {
        if self.players[by].frozen > 0 {
            return;
        }
        let (hb, hv) = (self.players[by].h, self.players[v].h);
        let (c, b) = (self.sim.body(hv), self.sim.body(hb));
        let (x, y) = (c.px, c.py);
        if let Some((vx, vy)) = poost(b.px, b.py, b.vx, b.vy, x, y, self.phys.pop_radius, self.phys.pop_impulse) {
            self.sim.set_velocity(hb, vx, vy);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// the keys PHYS_CLASSIC sets in constants.ts, and PHYS's value of each, are TAGBALLS
    #[test]
    fn tagballs_set_is_constants_ts() {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../src/shared/constants.ts")).unwrap();
        let block = |start: &str, end: &str| -> String {
            let a = src.find(start).unwrap_or_else(|| panic!("{start} missing"));
            let b = a + src[a..].find(end).unwrap();
            src[a..b].to_string()
        };
        let phys = block("export const PHYS = {", "} as const;");
        let classic = block("export const PHYS_CLASSIC", "\n};");
        let keys = |b: &str| -> Vec<(String, String)> {
            b.lines()
                .filter_map(|l| {
                    let l = l.trim();
                    let (k, v) = l.split_once(": ")?;
                    (k.chars().all(|c| c.is_ascii_alphanumeric()) && !k.is_empty() && l.ends_with(',')).then(|| (k.to_string(), v.trim_end_matches(',').to_string()))
                })
                .collect()
        };
        let set: Vec<String> = keys(&classic).into_iter().map(|(k, _)| k).collect();
        let mine: Vec<String> = TAGBALLS.iter().map(|(k, _)| k.to_string()).collect();
        let (mut a, mut b) = (set.clone(), mine.clone());
        a.sort();
        b.sort();
        assert_eq!(a, b, "PHYS_CLASSIC's keys");
        let ph = keys(&phys);
        for (k, v) in TAGBALLS {
            let s = &ph.iter().find(|(x, _)| x == k).unwrap_or_else(|| panic!("PHYS.{k} missing")).1;
            assert_eq!(s.parse::<f64>().unwrap_or_else(|_| panic!("PHYS.{k} = {s}")), v, "PHYS.{k}");
        }
    }
    #[test]
    fn tagballs_boost_adds() {
        // (from top speed straight: one boost on top; again at once: no more)
        let (x, _) = boosted_add(6.25, 0.0, 1.0, 0.0, false, 6.25, 12.5, 17.5, true);
        assert_eq!(x, 23.75);
        let (x, _) = boosted_add(23.75, 0.0, 1.0, 0.0, false, 6.25, 12.5, 17.5, true);
        assert_eq!(x, 23.75);
    }
}

#[cfg(test)]
mod feel_tests {
    use super::super::{base, FeatKind, Room, PHASE_PLAYING};
    use serde_json::{json, Value};

    /// a two-ball lab (A team 1, B team 2), its host A, the set's rules (physics 0 Classic, 1 TagBalls), playing
    fn lab(map: Value, physics: u8) -> (Room, usize, usize) {
        lab_with(map, physics, false)
    }
    /// lab, `c`: with a third ball C (team 1)
    fn lab_with(map: Value, physics: u8, c: bool) -> (Room, usize, usize) {
        let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        b["players"] = if c { json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }, { "name": "C", "team": 1 }]) } else { json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }]) };
        let teams: &[u8] = if c { &[1, 2, 1] } else { &[1, 2] };
        let mut room = Room::from_map(&map, &b, teams).expect("map engine");
        room.is_private = true;
        let ia = room.players.iter().position(|p| p.name == "A").unwrap();
        let ib = room.players.iter().position(|p| p.name == "B").unwrap();
        let id = room.players[ia].id;
        room.next.host_id = id;
        room.on_message(id, &json!({ "t": "settings", "settings": { "rules": { "physics": physics } } }));
        assert_eq!(room.phys.pop_all, physics == 0, "the set");
        room.start_countdown();
        room.phase_ends = room.tick + 1;
        for _ in 0..3000 {
            if room.phase == PHASE_PLAYING {
                break;
            }
            room.step();
        }
        room.step();
        (room, ia, ib)
    }
    fn place(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
        let h = room.players[i].h;
        room.sim.set_transform(h, x, y, 0.0);
        room.sim.set_velocity(h, vx, vy);
        let p = &mut room.players[i];
        (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
    }
    fn vel(room: &Room, i: usize) -> (f64, f64) {
        let b = room.sim.body(room.players[i].h);
        (b.vx, b.vy)
    }

    const S: f64 = 6.25;
    /// tag-dir.ts CASES: name, A's speed (x, y) from (10, 6), B's place and speed
    fn cases() -> Vec<(&'static str, f64, f64, f64, f64, f64, f64)> {
        vec![
            ("head on", S, 0.0, 13.5, 6.0, -S, 0.0),
            ("into a still carrier", S, 0.0, 12.5, 6.0, 0.0, 0.0),
            ("side, carrier crossing", S, 0.0, 12.9, 3.2, 0.0, S),
            ("same dir from behind", S, 0.0, 12.5, 6.0, 3.5, 0.0),
            ("same dir 15 deg", S * 0.26f64.cos(), S * 0.26f64.sin(), 10.3, 7.4, S, 0.0),
            ("same dir 30 deg", S * 0.52f64.cos(), S * 0.52f64.sin(), 10.5, 7.6, S, 0.0),
        ]
    }
    /// tag-dir.ts run: A's speed change on the touch tick (size, turn in degrees) and the closing speed as the touch
    /// began, as a plain bump or a carrier tag; a carrier tag also has a still ball C 1 tile ahead of B and 1.4 below
    /// its line, and checks C's shove is the pop's whole push (imp x (1 - d / radius))
    pub(super) fn tag_run(physics: u8, c: (&str, f64, f64, f64, f64, f64, f64), carrier: bool) -> Option<(f64, f64, f64)> {
        let mut tiles = vec!["##############################################".to_string(), "#............................................#".into(), "#.r..........................................#".into(), "#.R..........................................#".into()];
        for _ in 4..11 {
            tiles.push("#............................................#".into());
        }
        tiles.push("#..........................................b.#".into());
        tiles.push("#..........................................B.#".into());
        tiles.push("##############################################".into());
        let map = json!({ "id": "poost-lab", "name": "Poost lab", "author": "test", "mode": "ctf", "tiles": tiles });
        let (mut room, a, b) = lab_with(map, physics, carrier);
        let ic = room.players.iter().position(|p| p.name == "C");
        if carrier {
            let fl = room.feats.iter().find(|f| f.kind == FeatKind::Flag && f.team == 1).map(|f| (f.cx, f.cy)).unwrap();
            place(&mut room, b, fl.0, fl.1, 0.0, 0.0);
            for _ in 0..10 {
                if room.players[b].carrying >= 0 {
                    break;
                }
                room.step();
            }
            assert!(room.players[b].carrying >= 0, "B carries");
            room.players[b].shield_until = 0;
        }
        place(&mut room, a, 10.0, 6.0, c.1, c.2);
        place(&mut room, b, c.3, c.4, c.5, c.6);
        if let Some(ic) = ic {
            place(&mut room, ic, c.3 + 1.0, c.4 + 1.4, 0.0, 0.0);
        }
        for _ in 0..120 {
            room.players[a].keys = 0;
            room.players[b].keys = 0;
            let (pre, alive) = (vel(&room, a), room.players[b].alive);
            room.step();
            let now = vel(&room, a);
            let dv = (now.0 - pre.0, now.1 - pre.1);
            if (!carrier && dv.0.hypot(dv.1) > 0.3) || (carrier && alive && !room.players[b].alive) {
                let turn = (now.1.atan2(now.0) - pre.1.atan2(pre.0)).to_degrees();
                // (the closing speed as the touch began, as tag_shove_scale reads it)
                let (p, q) = (room.touch_vel[&room.players[a].h], room.touch_vel[&room.players[b].h]);
                let (ex, ey) = (q.4 - p.4, q.5 - p.5);
                let closing = ((p.1 - q.1) * ex + (p.2 - q.2) * ey) / ex.hypot(ey);
                if let Some(ic) = ic {
                    let (bb, cb) = (room.sim.body(room.players[b].h), room.sim.body(room.players[ic].h));
                    let d = (cb.px - bb.px).hypot(cb.py - bb.py);
                    let want = room.phys.pop_impulse * (1.0 - d / room.phys.pop_radius).max(0.0);
                    let got = cb.vx.hypot(cb.vy);
                    assert!((got - want).abs() < 1e-3, "{}: C keeps the whole shove, {got} for {want}", c.0);
                }
                return Some((dv.0.hypot(dv.1), turn, closing));
            }
        }
        None
    }

    #[test]
    fn carrier_tag_shove_by_closing_speed() {
        let before = [[8.30, 4.73, 5.96, 3.98, 3.99, 4.00], [10.14, 6.72, 8.01, 4.43, 4.04, 3.88]];
        let bumps = [6.72, 3.30, 4.32, 1.01, 0.61, 0.51];
        for physics in [0u8, 1] {
            for (k, c) in cases().into_iter().enumerate() {
                let (bump, tag) = (tag_run(physics, c, false).unwrap(), tag_run(physics, c, true).unwrap());
                eprintln!("{} {:24} closing {:.2} bump dv {:.2} turn {:.0} | tag dv {:.2} turn {:.0}", if physics == 0 { "Classic " } else { "TagBalls" }, c.0, tag.2, bump.0, bump.1, tag.0, tag.1);
                let was = before[physics as usize][k];
                assert!((bump.0 - bumps[k]).abs() < 0.01, "{}: a plain bump as before", c.0);
                if k == 0 || physics == 0 {
                    // (Classic keeps the whole shove at every closing speed: TAG_SHOVE_MIN_CLASSIC, its measured tags)
                    assert!((k > 0 || tag.2 > super::super::TAG_SHOVE_FULL) && (tag.0 - was).abs() < 0.01, "{}: the whole shove, as before", c.0);
                } else {
                    assert!(tag.0 < was - 0.3, "{}: less shove than before ({} for {was})", c.0, tag.0);
                }
                if k == 4 && physics == 1 {
                    assert!(tag.1.abs() < 22.0, "15 deg: the tagger turns {} degrees, 49 before", tag.1);
                }
            }
        }
    }

    fn tag_lab_run(physics: u8, nf: bool, c: (&str, f64, f64, f64, f64, f64, f64), back: f64, shield: Option<u32>, met: bool, hold: Option<usize>, unshield: Option<usize>) -> Option<(usize, usize, [f64; 4])> {
        let keys = |vx: f64, vy: f64| -> u32 { (if vx > 0.5 { 8 } else if vx < -0.5 { 4 } else { 0 }) | (if vy > 0.5 { 2 } else if vy < -0.5 { 1 } else { 0 }) };
        let (ka, kb) = (keys(c.1, c.2), keys(c.5, c.6));
        let mut tiles = vec!["##############################################".to_string(), "#............................................#".into(), if nf { "#.Y..........................................#".into() } else { "#.r..........................................#".into() }, "#.R..........................................#".into()];
        for _ in 4..11 {
            tiles.push("#............................................#".into());
        }
        tiles.push(if nf { "#............................................#".into() } else { "#..........................................b.#".into() });
        tiles.push("#..........................................B.#".into());
        tiles.push("##############################################".into());
        let map = json!({ "id": "poost-lab", "name": "Poost lab", "author": "test", "mode": if nf { "nf" } else { "ctf" }, "tiles": tiles });
        let (mut room, a, b) = lab_with(map, physics, false);
        room.tag_met = met;
        let fl = room.feats.iter().find(|f| f.kind == FeatKind::Flag && f.team == if nf { 0 } else { 1 }).map(|f| (f.cx, f.cy)).unwrap();
        place(&mut room, b, fl.0, fl.1, 0.0, 0.0);
        for _ in 0..10 {
            if room.players[b].carrying >= 0 {
                break;
            }
            room.step();
        }
        assert!(room.players[b].carrying >= 0, "B carries");
        room.players[b].shield_until = shield.map_or(0, |s| room.tick + s);
        let sp = c.1.hypot(c.2);
        let (ux, uy) = (c.1 / sp, c.2 / sp);
        place(&mut room, a, 10.0 - ux * back, 6.0 - uy * back, c.1, c.2);
        place(&mut room, b, c.3, c.4, c.5, c.6);
        let (ha, hb) = (room.players[a].h, room.players[b].h);
        let (mut met_yet, mut began_at) = (false, 0);
        for k in 0..200 {
            let held = !met_yet;
            room.players[a].keys = if held { 0 } else { ka };
            room.players[b].keys = if held { 0 } else { kb };
            if held {
                room.sim.set_velocity(ha, c.1, c.2);
                room.sim.set_velocity(hb, c.5, c.6);
            }
            if unshield == Some(k) {
                room.players[b].shield_until = 0;
            }
            if hold == Some(k) {
                room.players[b].shield_until = room.tick + 5;
            }
            let (pre, alive) = (vel(&room, a), room.players[b].alive);
            room.step();
            let n = room.sim.steps;
            let began = room.touch_vel.get(&ha).map_or(false, |t| t.0 == n) && room.touch_vel.get(&hb).map_or(false, |t| t.0 == n);
            met_yet |= began;
            if began {
                began_at = k;
            }
            if hold == Some(k) || (alive && !room.players[b].alive) {
                let now = vel(&room, a);
                return Some((k, began_at, [pre.0.hypot(pre.1), now.0 * ux + now.1 * uy, -now.0 * uy + now.1 * ux, began as u8 as f64]));
            }
        }
        None
    }
    /// tag_lab_run twice: A's velocity after the tag step, and the pop's push on A (that velocity less A's on the same
    /// step with the tag held off), along its heading and across, whether the touch began on the tag step, and for a tag
    /// counted later, the push (along, across) of a tag as they met (B's shield taken off on the step their touch began)
    pub(super) fn tag_lab(physics: u8, nf: bool, c: (&str, f64, f64, f64, f64, f64, f64), back: f64, shield: Option<u32>, met: bool) -> Option<[f64; 7]> {
        let push = |unshield: Option<usize>| -> Option<(usize, usize, [f64; 4], f64, f64)> {
            let (k, k0, r) = tag_lab_run(physics, nf, c, back, shield, met, None, unshield)?;
            let (_, _, q) = tag_lab_run(physics, nf, c, back, shield, met, Some(k), unshield)?;
            Some((k, k0, r, r[1] - q[1], r[2] - q[2]))
        };
        let (_, k0, r, pa, pc) = push(None)?;
        let (fa, fc) = if r[3] > 0.5 { (pa, pc) } else { push(Some(k0)).map(|m| (m.3, m.4))? };
        Some([r[1], r[2], pa, pc, r[3], fa, fc])
    }

    /// stats of one column: min, max, mean, sd
    fn stats(v: &[f64]) -> (f64, f64, f64, f64) {
        let m = v.iter().sum::<f64>() / v.len().max(1) as f64;
        let sd = (v.iter().map(|x| (x - m) * (x - m)).sum::<f64>() / v.len().max(1) as f64).sqrt();
        (v.iter().cloned().fold(f64::MAX, f64::min), v.iter().cloned().fold(f64::MIN, f64::max), m, sd)
    }
    /// the approaches tag-met is measured on: tag-dir.ts's first four (a carrier's grab shield is run out on a toucher
    /// in each)
    fn met_cases() -> Vec<(&'static str, f64, f64, f64, f64, f64, f64)> {
        cases().into_iter().take(4).collect()
    }
    /// the pop's push on A for 50 phases of a fresh touch, and for B's grab shield running out 1 to 50 steps after the
    /// start (A pressing on)
    fn met_runs(physics: u8, nf: bool, c: (&str, f64, f64, f64, f64, f64, f64), met: bool) -> (Vec<[f64; 7]>, Vec<[f64; 7]>) {
        let fresh = (0..50).filter_map(|j| tag_lab(physics, nf, c, j as f64 * 0.0042, None, met)).collect();
        let shield = (1..=50).filter_map(|j| tag_lab(physics, nf, c, 0.0, Some(j), met)).collect();
        (fresh, shield)
    }

    #[test]
    fn tag_met_one_push_however_the_tag_counts() {
        for nf in [false, true] {
            for c in met_cases() {
                let (fresh, shield) = met_runs(0, nf, c, true);
                let (fresh0, shield0) = met_runs(0, nf, c, false);
                let col = |v: &[[f64; 7]], k: usize| stats(&v.iter().map(|r| r[k]).collect::<Vec<_>>());
                let out: Vec<[f64; 7]> = shield.iter().filter(|r| r[4] < 0.5).cloned().collect();
                let out0: Vec<[f64; 7]> = shield0.iter().filter(|r| r[4] < 0.5).cloned().collect();
                let off = |v: &[[f64; 7]]| v.iter().map(|r| (r[2] - r[5]).abs().max((r[3] - r[6]).abs())).fold(0.0, f64::max);
                let (push, pushc) = (col(&fresh, 2), col(&fresh, 3));
                eprintln!("TAGMET {} {:22} fresh push {:.2} sd {:.2} across {:.2} sd {:.2} | shield-out n {} push after {:.2} to {:.2} before {:.2} to {:.2}, as they met {:.2} to {:.2}; most off after {:.2} before {:.2} | every shield run's push sd after {:.2} before {:.2}", if nf { "nf " } else { "ctf" }, c.0, push.2, push.3, pushc.2, pushc.3, out.len(), col(&out, 2).0, col(&out, 2).1, col(&out0, 2).0, col(&out0, 2).1, col(&out, 5).0, col(&out, 5).1, off(&out), off(&out0), col(&shield, 2).3, col(&shield0, 2).3);
                for r in &out {
                    eprintln!("TAGMET-RUN {} {:22} push {:.3} {:.3} as they met {:.3} {:.3}", if nf { "nf " } else { "ctf" }, c.0, r[2], r[3], r[5], r[6]);
                }
                assert!(push.3 < 0.2 && pushc.3 < 0.2, "{}: fresh touches tight", c.0);
                assert!(!out.is_empty() && out.len() == out0.len(), "{}: the shield runs out on A in some runs", c.0);
                assert!(fresh == fresh0, "{}: fresh tags the same with tag_met off", c.0);
                assert!(off(&out) < 0.3, "{}: a shield-out tag pushes A as a tag as they met ({:.2} off)", c.0, off(&out));
                assert!(off(&out0) > 1.5, "{}: control, tag_met off ({:.2} off)", c.0, off(&out0));
            }
        }
        // (the room info says tm on a map with a flag, for the page's guess; none with the rule off)
        let tiles = vec!["#######".to_string(), "#R.Y.B#".into(), "#######".into()];
        let (mut room, _, _) = lab(json!({ "id": "tm", "name": "tm", "author": "t", "mode": "nf", "tiles": tiles }), 0);
        assert_eq!(crate::session::room_info("t", &room, "wnam", None)["tm"], json!(1), "tm said on a flag map");
        room.tag_met = false;
        assert!(crate::session::room_info("t", &room, "wnam", None).get("tm").is_none(), "no tm with the rule off");
        // (TagBalls: the same both ways)
        for c in met_cases() {
            let (f1, s1) = met_runs(1, true, c, true);
            let (f0, s0) = met_runs(1, true, c, false);
            assert!(f1 == f0 && s1 == s0, "{}: TagBalls as before", c.0);
        }
    }

    /// tag-met with chasers: lab_with plus `extra` balls on the
    /// given teams, parked far off
    fn chase_lab(map: Value, extra: &[u8]) -> (Room, usize, usize, Vec<usize>) {
        let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        let mut players = vec![json!({ "name": "A", "team": 1 }), json!({ "name": "B", "team": 2 })];
        let mut teams = vec![1u8, 2];
        for (k, &t) in extra.iter().enumerate() {
            players.push(json!({ "name": format!("C{k}"), "team": t }));
            teams.push(t);
        }
        b["players"] = Value::Array(players);
        let mut room = Room::from_map(&map, &b, &teams).expect("map engine");
        room.is_private = true;
        let ia = room.players.iter().position(|p| p.name == "A").unwrap();
        let ib = room.players.iter().position(|p| p.name == "B").unwrap();
        let cs = (0..extra.len()).map(|k| room.players.iter().position(|p| p.name == format!("C{k}")).unwrap()).collect();
        let id = room.players[ia].id;
        room.next.host_id = id;
        room.on_message(id, &json!({ "t": "settings", "settings": { "rules": { "physics": 0 } } }));
        room.start_countdown();
        room.phase_ends = room.tick + 1;
        for _ in 0..3000 {
            if room.phase == PHASE_PLAYING {
                break;
            }
            room.step();
        }
        room.step();
        (room, ia, ib, cs)
    }
    /// one carrier tag as tag_lab_run, B's grab shield out `shield` steps after the start, with chasers: each (team,
    /// 'A' or 'B', steps after A and B met) comes onto that ball from its far side (fanned out 40 degrees apart) at 2
    /// tiles/s, a fresh touch. `hold`/`unshield` as tag_lab_run. Returns (tag step, meet step, A's velocity along and
    /// across after the tag step, whether A was the tagger, whether A and B's touch began on the tag step: a fresh tag)
    fn chase_run(nf: bool, c: (&str, f64, f64, f64, f64, f64, f64), shield: u32, met: bool, ch: &[(u8, char, usize)], hold: Option<usize>, unshield: Option<usize>) -> Option<(usize, usize, f64, f64, bool, bool)> {
        let keys = |vx: f64, vy: f64| -> u32 { (if vx > 0.5 { 8 } else if vx < -0.5 { 4 } else { 0 }) | (if vy > 0.5 { 2 } else if vy < -0.5 { 1 } else { 0 }) };
        let (ka, kb) = (keys(c.1, c.2), keys(c.5, c.6));
        let mut tiles = vec!["##############################################".to_string(), "#............................................#".into(), if nf { "#.Y..........................................#".into() } else { "#.r..........................................#".into() }, "#.R..........................................#".into()];
        for _ in 4..11 {
            tiles.push("#............................................#".into());
        }
        tiles.push(if nf { "#............................................#".into() } else { "#..........................................b.#".into() });
        tiles.push("#..........................................B.#".into());
        tiles.push("##############################################".into());
        let map = json!({ "id": "poost-chase", "name": "Poost chase", "author": "test", "mode": if nf { "nf" } else { "ctf" }, "tiles": tiles });
        let teams: Vec<u8> = ch.iter().map(|x| x.0).collect();
        let (mut room, a, b, cs) = chase_lab(map, &teams);
        room.tag_met = met;
        let park = |room: &mut Room, cs: &[usize]| for (k, &i) in cs.iter().enumerate() {
            place(room, i, 40.0, 3.0 + 2.0 * k as f64, 0.0, 0.0);
        };
        park(&mut room, &cs);
        let fl = room.feats.iter().find(|f| f.kind == FeatKind::Flag && f.team == if nf { 0 } else { 1 }).map(|f| (f.cx, f.cy)).unwrap();
        place(&mut room, b, fl.0, fl.1, 0.0, 0.0);
        for _ in 0..10 {
            if room.players[b].carrying >= 0 {
                break;
            }
            room.step();
        }
        if room.players[b].carrying < 0 {
            return None;
        }
        room.players[b].shield_until = room.tick + shield;
        let sp = c.1.hypot(c.2);
        let (ux, uy) = (c.1 / sp, c.2 / sp);
        place(&mut room, a, 10.0, 6.0, c.1, c.2);
        place(&mut room, b, c.3, c.4, c.5, c.6);
        park(&mut room, &cs);
        let (ha, hb) = (room.players[a].h, room.players[b].h);
        let (mut met_yet, mut began_at) = (false, 0usize);
        for k in 0..200 {
            let held = !met_yet;
            room.players[a].keys = if held { 0 } else { ka };
            room.players[b].keys = if held { 0 } else { kb };
            for &i in &cs {
                room.players[i].keys = 0;
            }
            if held {
                room.sim.set_velocity(ha, c.1, c.2);
                room.sim.set_velocity(hb, c.5, c.6);
            }
            for (q, &(_, on, after)) in ch.iter().enumerate() {
                if met_yet && k == began_at + after {
                    let (pa, pb) = (room.sim.body(ha), room.sim.body(hb));
                    let (ax, ay, bx, by) = (pa.px, pa.py, pb.px, pb.py);
                    let (tx, ty, ox, oy, ti) = if on == 'B' { (bx, by, bx - ax, by - ay, b) } else { (ax, ay, ax - bx, ay - by, a) };
                    let ang = [0.0f64, 40.0, -40.0, 80.0, -80.0][q % 5].to_radians();
                    let (ox, oy) = (ox * ang.cos() - oy * ang.sin(), ox * ang.sin() + oy * ang.cos());
                    let ol = ox.hypot(oy).max(1e-6);
                    let gap = room.radius_of(ti) + room.radius_of(cs[q]) + 0.02;
                    place(&mut room, cs[q], tx + ox / ol * gap, ty + oy / ol * gap, -ox / ol * 2.0, -oy / ol * 2.0);
                }
            }
            if unshield == Some(k) {
                room.players[b].shield_until = 0;
            }
            if hold == Some(k) {
                room.players[b].shield_until = room.tick + 5;
            }
            let (alive, tags0) = (room.players[b].alive, room.players[a].ext.stats.tags);
            room.step();
            let n = room.sim.steps;
            if !met_yet && room.touch_vel.get(&ha).map_or(false, |t| t.0 == n) && room.touch_vel.get(&hb).map_or(false, |t| t.0 == n) {
                began_at = k;
                met_yet = true;
            }
            if hold == Some(k) || (alive && !room.players[b].alive) {
                let now = vel(&room, a);
                let by_a = hold == Some(k) || room.players[a].ext.stats.tags > tags0;
                let fresh = room.touch_vel.get(&ha).map_or(false, |t| t.0 == n) && room.touch_vel.get(&hb).map_or(false, |t| t.0 == n);
                return Some((k, began_at, now.0 * ux + now.1 * uy, -now.0 * uy + now.1 * ux, by_a, fresh));
            }
        }
        None
    }
    /// the pop's push on A (velocity after the tag step less the same step with the tag held off), along and across,
    /// whether A tagged and whether the tag was fresh
    fn chase_push(nf: bool, c: (&str, f64, f64, f64, f64, f64, f64), shield: u32, met: bool, ch: &[(u8, char, usize)], unshield: Option<usize>) -> Option<(usize, usize, f64, f64, bool, bool)> {
        let (k, k0, a1, c1, by_a, fresh) = chase_run(nf, c, shield, met, ch, None, unshield)?;
        let (_, _, a2, c2, _, _) = chase_run(nf, c, shield, met, ch, Some(k), unshield)?;
        Some((k, k0, a1 - a2, c1 - c2, by_a, fresh))
    }

    #[test]
    fn tag_met_with_chasers() {
        let sets: Vec<(&str, Vec<(u8, char, usize)>)> = vec![
            ("1 on B", vec![(2, 'B', 2)]),
            ("1 on A", vec![(1, 'A', 2)]),
            ("1 rival on A", vec![(2, 'A', 2)]),
            ("2", vec![(2, 'B', 1), (1, 'A', 3)]),
            ("3", vec![(2, 'B', 1), (2, 'B', 3), (1, 'A', 2)]),
            ("4", vec![(2, 'B', 1), (2, 'B', 2), (1, 'A', 3), (2, 'A', 4)]),
        ];
        let (mut rows, mut fresh) = (0, 0);
        for nf in [false, true] {
            for c in met_cases() {
                let (mut off_most, rows0) = (0.0f64, rows);
                for (name, ch) in &sets {
                    for shield in [8u32, 14, 20, 24, 30, 40] {
                        let Some((_, k0, _, _, _, _)) = chase_run(nf, c, shield, true, &[], None, None) else { continue };
                        let (Some(m), Some(on), Some(off)) = (chase_push(nf, c, shield, true, &[], Some(k0)), chase_push(nf, c, shield, true, ch, None), chase_push(nf, c, shield, false, ch, None)) else { continue };
                        // (a fresh tag, A and B having come apart and met again: the same both ways)
                        if on.5 && on.4 && on.0 == off.0 {
                            assert!(on.2 == off.2 && on.3 == off.3, "{} {} {name} sh{shield}: a fresh tag the same both ways", nf, c.0);
                            fresh += 1;
                            continue;
                        }
                        // (a late tag only: the chasers came after the meeting, A the tagger)
                        if on.0 <= on.1 + 1 || !on.4 || !off.4 || on.0 != off.0 {
                            eprintln!("TAGMET-CHASE {} {:22} {name:12} sh{shield}: skipped (tag at {} met {} by A {})", if nf { "nf " } else { "ctf" }, c.0, on.0, on.1, on.4);
                            continue;
                        }
                        eprintln!("TAGMET-CHASE {} {:22} {name:12} sh{shield}: tag {} met {} push on {:.2} {:.2} off {:.2} {:.2} as they met {:.2} {:.2}", if nf { "nf " } else { "ctf" }, c.0, on.0, on.1, on.2, on.3, off.2, off.3, m.2, m.3);
                        assert!((on.2 - m.2).abs() < 0.3 && (on.3 - m.3).abs() < 0.3, "{} {} {name} sh{shield}: a late tag with chasers pushes as they met ({:.2} {:.2} for {:.2} {:.2})", nf, c.0, on.2, on.3, m.2, m.3);
                        off_most = off_most.max((off.2 - m.2).abs().max((off.3 - m.3).abs()));
                        rows += 1;
                    }
                }
                assert!(rows == rows0 || off_most > 1.5, "{} {}: control, tag_met off ({:.2} off at most)", nf, c.0, off_most);
            }
        }
        eprintln!("TAGMET-CHASE late tags {rows}, fresh tags after coming apart {fresh}");
        assert!(rows >= 60, "enough late tags ({rows})");
    }

    #[test]
    fn oil_gives_three_slicks() {
        let slicks = |charges: Option<u32>| -> (u32, usize) {
            let tiles: Vec<String> = (0..14).map(|y| if y == 0 || y == 13 { "#".repeat(30) } else if y == 2 { "#.r..........................#".into() } else if y == 3 { "#.R..........................#".into() } else if y == 11 { "#..........................b.#".into() } else if y == 12 { "#..........................B.#".into() } else { format!("#{}#", ".".repeat(28)) }).collect();
            let map = json!({ "id": "oil-lab", "name": "Oil lab", "author": "test", "mode": "ctf", "tiles": tiles });
            let (mut room, a, b) = lab(map, 0);
            place(&mut room, b, 26.5, 11.5, 0.0, 0.0);
            place(&mut room, a, 4.5, 6.5, 3.0, 0.0);
            room.give_powerup(a, super::super::PU_OIL);
            if let Some(k) = charges {
                room.players[a].oil = k;
            }
            let got = room.players[a].oil;
            let mut laid = 0;
            for press in 0..4 {
                for t in 0..30 {
                    room.players[a].keys = if t < 3 { 16 } else { 0 };
                    room.events.clear();
                    room.step();
                    laid += room.events.iter().filter(|e| matches!(e, super::super::Event::Oil { tr: false, .. })).count().min(1);
                }
                assert!(room.players[a].oil == got.saturating_sub(press + 1), "press {press}: charges {}", room.players[a].oil);
            }
            (got, laid)
        };
        assert_eq!(super::super::POWER_OIL_CHARGES, 3);
        assert_eq!(slicks(None), (3, 3), "3 charges, 3 slicks");
        assert_eq!(slicks(Some(2)), (2, 2), "control: 2 charges planted, 2 slicks");
    }

    /// portal.ts run: A into the portal at 5 tiles/s; B rolling away from the exit, `past` tiles beyond it and `side`
    /// off its line as A comes out: B's speed change on A's exit tick (portal.ts placed B at a fixed tick; here on the
    /// tick A comes through, B's place the same)
    pub(super) fn portal_run(physics: u8, past: f64, side: f64) -> f64 {
        let (w, h) = (30usize, 14usize);
        let mut g: Vec<Vec<char>> = (0..h).map(|y| (0..w).map(|x| if x == 0 || y == 0 || x == w - 1 || y == h - 1 { '#' } else { '.' }).collect()).collect();
        g[2][2] = 'r';
        g[3][2] = 'R';
        g[11][27] = 'b';
        g[12][27] = 'B';
        g[7][4] = 'p';
        g[7][16] = 'p';
        let tiles: Vec<String> = g.iter().map(|r| r.iter().collect()).collect();
        let map = json!({ "id": "portal-lab", "name": "P", "author": "t", "mode": "ctf", "tiles": tiles, "portals": [[[4, 7], [16, 7]]] });
        let (mut room, a, b) = lab(map, physics);
        place(&mut room, a, 2.5, 7.5, 5.0, 0.0);
        let mut placed = false;
        for _ in 0..80 {
            room.players[a].keys = 0;
            room.players[b].keys = 0;
            let ax = room.sim.body(room.players[a].h).px;
            // (B placed on the tick A comes through: A reaches the portal's reach, 0.375 + 0.475 short of its middle)
            let avx = room.sim.body(room.players[a].h).vx;
            if !placed && ax + avx / 60.0 > 4.5 - 0.85 {
                place(&mut room, b, 16.5 + side, 7.5 + past - 6.25 / 60.0, 0.0, 6.25);
                placed = true;
            }
            let pre = vel(&room, b);
            room.step();
            if (room.sim.body(room.players[a].h).px - ax).abs() > 3.0 {
                let now = vel(&room, b);
                return (now.0 - pre.0).hypot(now.1 - pre.1);
            }
        }
        panic!("no portal exit");
    }

    #[test]
    fn portal_exit_shove_radius() {
        let at = [(0.8, 0.0), (1.0, 0.0), (1.5, 0.0), (2.5, 0.0), (0.5, 1.0), (1.0, 1.0)];
        let row = |physics: u8| -> Vec<f64> { at.iter().map(|&(p, s)| portal_run(physics, p, s)).collect() };
        let (c, t) = (row(0), row(1));
        eprintln!("Classic  {:?}\nTagBalls {:?}", c.iter().map(|v| format!("{v:.2}")).collect::<Vec<_>>(), t.iter().map(|v| format!("{v:.2}")).collect::<Vec<_>>());
        assert!(t.iter().all(|&v| v < 0.1), "TagBalls: no shove, as before");
        for (k, &(p, s)) in at.iter().enumerate() {
            let want = 5.5 * (1.0 - (p * p + s * s).sqrt() / 4.0) - 0.05;
            assert!((c[k] - want).abs() < 0.25, "Classic {p}/{s}: {} for about {want:.2} (4 tiles, 5.5)", c[k]);
        }
    }
}
