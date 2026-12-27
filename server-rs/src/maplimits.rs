//! Map limits and a room's tick budget (de767c83: shared/mapLimits.ts mapLimitProblem, server/tickBudget.ts), as the
//! Node room box has them. A map that isn't built in is checked from its rows alone, before anything is parsed: over a
//! hard limit (size, area, wall sides, pieces) it never loads, over a soft one (boosts, bombs and powerups for its size,
//! holes, gates and bumpers, portals, the lists) it is never picked for a public game (rotations.rs). Each room's tick is
//! timed (net.rs): a second's p99 over 8 ms for 10 s in a row is logged and listed in /healthz `slowRooms`; a second's
//! mean over 25 ms for 10 s in a row closes a room on a map that isn't built in, its players told why.
use serde_json::Value;

/// mapLimits.ts's limits (big-maps, room-14b: raised to hold every classic map that plays, the pieces' area rule gone;
/// each bound's cost measured at the bound, docs in mapLimits.ts)
pub const MAP_SIDE_LIMIT: usize = 2_048;
pub const MAP_AREA_LIMIT: usize = 640_000;
pub const MAP_EDGES_LIMIT: usize = 24_000;
pub const FEATURES_LIMIT: usize = 16_384;
pub const ACTIVE_LIMIT: usize = 6_144;
pub const PORTALS_LIMIT: usize = 1_024;
pub const LIST_LIMIT: usize = 1_024;
/// the most gate and button wall changes a tick's "ev" message carries (session.rs TickOut::make): one button can switch
/// every gate on the map (ACTIVE_LIMIT, some 28 bytes each to every page); past this the rest go out on the next ticks,
/// oldest first, each in its state then. The room's play is not held, only the wire. No map within V1 reaches it; the
/// most gates on one button in the classic catalogue is 1,523 (6 maps of 91,808 over 1,024)
pub const GATE_WIRE_CAP: usize = 1_024;
/// one set of limits: the current one (LIMITS) and the one a room before big-maps held (V1: a public game's pick still
/// keeps to it, rotations.rs)
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    pub side: usize,
    pub area: usize,
    pub edges: usize,
    pub features: usize,
    /// boosts, bombs and powerups: (base, one more every `per` tiles); None: none of their own (the features' bound)
    pub pieces: Option<(usize, usize)>,
    pub active: usize,
    pub portals: usize,
    pub list: usize,
}
pub const LIMITS: Limits = Limits { side: MAP_SIDE_LIMIT, area: MAP_AREA_LIMIT, edges: MAP_EDGES_LIMIT, features: FEATURES_LIMIT, pieces: None, active: ACTIVE_LIMIT, portals: PORTALS_LIMIT, list: LIST_LIMIT };
pub const V1: Limits = Limits { side: 1300, area: 640_000, edges: 24_000, features: 9_500, pieces: Some((160, 1500)), active: 400, portals: 64, list: 128 };
const WALL: &str = "#=~&$+¦£¢¥¿©7913 ";
const PIECE: &str = "omn@%";
const ACTIVE: &str = "GwghjkUIJKO+";

/// a number as toLocaleString('en-US') writes a whole one
fn n(v: usize) -> String {
    let s = v.to_string();
    let mut out = String::new();
    for (k, c) in s.chars().enumerate() {
        if k > 0 && (s.len() - k) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// mapLimitProblem: the first limit the map is over (its words for the player, and whether it's a hard one), or none.
/// Reads the rows as text (UTF-16 units, as JavaScript's string length and index), never parses them.
pub fn map_limit_problem(def: &Value) -> Option<(String, bool)> {
    map_limit_problem_with(def, &LIMITS)
}
/// map_limit_problem against one set of limits
pub fn map_limit_problem_with(def: &Value, lim: &Limits) -> Option<(String, bool)> {
    let tiles = def["tiles"].as_array()?;
    let mut views: Vec<&Vec<Value>> = vec![tiles];
    if let Some(ls) = def["layers"].as_array() {
        views.extend(ls.iter().filter_map(|l| l["tiles"].as_array()));
    }
    let rows_of = |t: &Vec<Value>| -> Vec<Option<Vec<u16>>> { t.iter().map(|r| r.as_str().map(|s| s.encode_utf16().collect())).collect() };
    let mut area = 0usize;
    for t in &views {
        let w = t.iter().filter_map(|r| r.as_str()).map(|s| s.encode_utf16().count()).max().unwrap_or(0);
        if t.len() > lim.side || w > lim.side {
            return Some((format!("That map is too big: {} by {} at most.", n(lim.side), n(lim.side)), true));
        }
        area += t.len() * w;
    }
    if area > lim.area {
        return Some((format!("That map is too big: {} tiles at most.", n(lim.area)), true));
    }
    let is = |set: &str, c: u16| char::from_u32(c as u32).map_or(false, |c| set.contains(c));
    let (mut edges, mut pieces, mut portals, mut feats, mut active) = (0usize, 0usize, 0usize, 0usize, 0usize);
    for t in &views {
        let rows = rows_of(t);
        for y in 0..rows.len() {
            let Some(r) = &rows[y] else { continue };
            let empty = vec![];
            let up = if y > 0 { rows[y - 1].as_ref().unwrap_or(&empty) } else { &empty };
            let down = rows.get(y + 1).and_then(|d| d.as_ref()).unwrap_or(&empty);
            for x in 0..r.len() {
                let c = r[x];
                if is(WALL, c) {
                    if x > 0 && !is(WALL, r[x - 1]) {
                        edges += 1;
                    }
                    if x + 1 < r.len() && !is(WALL, r[x + 1]) {
                        edges += 1;
                    }
                    if y > 0 && x < up.len() && !is(WALL, up[x]) {
                        edges += 1;
                    }
                    if y + 1 < rows.len() && x < down.len() && !is(WALL, down[x]) {
                        edges += 1;
                    }
                    continue;
                }
                if c == b'.' as u16 {
                    continue;
                }
                feats += 1;
                if is(PIECE, c) {
                    pieces += 1;
                } else if c == b'p' as u16 {
                    portals += 1;
                } else if is(ACTIVE, c) {
                    active += 1;
                }
            }
            if edges > lim.edges {
                return Some((format!("Too many walls: {} wall sides at most.", n(lim.edges)), true));
            }
            if feats > lim.features {
                return Some((format!("Too many pieces: {} at most.", n(lim.features)), true));
            }
        }
    }
    if let Some((base, per)) = lim.pieces {
        let pl = base + area / per;
        if pieces > pl {
            return Some((format!("Too many boosts, bombs and powerups: {} at most on a map this size.", n(pl)), false));
        }
    }
    if active > lim.active {
        return Some((format!("Too many holes, gates and bumpers: {} at most.", n(lim.active)), false));
    }
    if portals > lim.portals {
        return Some((format!("Too many portals: {} at most.", n(lim.portals)), false));
    }
    for (k, what) in [("links", "button links"), ("portals", "portal pairs"), ("oneWay", "one-way portals"), ("spawnZones", "spawn spots")] {
        if def[k].as_array().map_or(false, |l| l.len() > lim.list) {
            return Some((format!("Too many {what}: {} at most.", n(lim.list)), false));
        }
    }
    None
}

/// mapLimits.ts portalsOver: over the portal limits (portal tiles, or the portal pairs' or one-way trips' lists). The one
/// soft limit a custom game still may not pass here (custom.rs map_problem): each ball checks every portal each tick, and
/// 2,000 portals took a 16-ball room to a 52 ms p99 tick, slowing every room in the process (tsoff8c-94); the site plays
/// such a map with the extra portals left out.
pub fn portals_over(def: &Value) -> bool {
    let Some(tiles) = def["tiles"].as_array() else { return false };
    let mut views: Vec<&Vec<Value>> = vec![tiles];
    if let Some(ls) = def["layers"].as_array() {
        views.extend(ls.iter().filter_map(|l| l["tiles"].as_array()));
    }
    let portals: usize = views.iter().flat_map(|t| t.iter()).filter_map(|r| r.as_str()).map(|s| s.chars().filter(|&c| c == 'p').count()).sum();
    portals > PORTALS_LIMIT || ["portals", "oneWay"].iter().any(|k| def[*k].as_array().map_or(false, |l| l.len() > LIST_LIMIT))
}

/// what keeps a custom game's map off this room (custom.rs map_problem "map limits"): a hard limit, or the portal limits;
/// over another soft limit (a map published before the limits) it plays, as the Node room played it (custom-soft-limits,
/// tsoff8c-94), never picked for a public game (rotations.rs), the tick budget closing it if it slows the process
pub fn custom_map_refuses(def: &Value) -> bool {
    map_limit_problem(def).map_or(false, |(_, hard)| hard || portals_over(def))
}

/// tickBudget.ts TICK_BUDGET and SLOW_ROOM_MSG
pub const WARN_P99_MS: f64 = 8.0;
pub const CLOSE_MS: f64 = 25.0;
pub const SECS: u32 = 10;
pub const SLOW_ROOM_MSG: &str = "This game was closed: its map made the server too slow for everyone on it.";

/// tickBudget.ts TickBudget: a room's step times a second at a time
#[derive(Default, Debug)]
pub struct TickBudget {
    ms: Vec<f64>,
    sec_start: f64,
    started: bool,
    warn_run: u32,
    close_run: u32,
    warned_at: Option<f64>,
    pub p99: f64,
    pub mean: f64,
}
#[derive(Debug, PartialEq, Eq)]
pub enum Verdict {
    Warn,
    Close,
}
impl TickBudget {
    /// one step that took `ms`, at `now` (ms): a warning or the close when a second ends over the line long enough
    /// (`custom`: a map that isn't built in, the only kind ever closed)
    pub fn add(&mut self, ms: f64, now: f64, custom: bool) -> Option<Verdict> {
        if !self.started {
            self.started = true;
            self.sec_start = now;
        }
        self.ms.push(ms);
        if now - self.sec_start < 1000.0 {
            return None;
        }
        let mut s = std::mem::take(&mut self.ms);
        s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        self.p99 = s[((s.len() - 1) as f64 * 0.99) as usize];
        self.mean = s.iter().sum::<f64>() / s.len() as f64;
        self.sec_start = now;
        self.warn_run = if self.p99 > WARN_P99_MS { self.warn_run + 1 } else { 0 };
        self.close_run = if self.mean > CLOSE_MS { self.close_run + 1 } else { 0 };
        if custom && self.close_run >= SECS {
            return Some(Verdict::Close);
        }
        if self.warn_run >= SECS && self.warned_at.map_or(true, |w| now - w >= 60_000.0) {
            self.warned_at = Some(now);
            return Some(Verdict::Warn);
        }
        None
    }
}

/// `tb-rooms maplimits <file>` (tools/maplimits-dump.ts): every map's answer as the TypeScript gave it, against the
/// raised limits or (`v1`) the ones before them
pub fn check(path: &str) {
    let js: Value = serde_json::from_str(&std::fs::read_to_string(path).expect("file")).expect("json");
    let (mut n, mut same) = (0, 0);
    for x in js.as_array().unwrap() {
        n += 1;
        let got = map_limit_problem_with(&x["def"], if x["v1"] == true { &V1 } else { &LIMITS });
        let want = if x["want"].is_null() { None } else { Some((x["want"]["msg"].as_str().unwrap_or("").to_string(), x["want"]["hard"] == true)) };
        if got == want {
            same += 1;
        } else if n - same <= 5 {
            say!("{}: rs {got:?} ts {want:?}", x["def"]["id"]);
        }
    }
    say!("map limits: {same} of {n} identical");
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn limits_and_budget() {
        let small = json!({ "tiles": ["#####", "#rRo#", "#bBp#", "#####"] });
        assert_eq!(map_limit_problem(&small), None);
        let wide = json!({ "tiles": ["#".repeat(2049)] });
        assert_eq!(map_limit_problem(&wide), Some(("That map is too big: 2,048 by 2,048 at most.".into(), true)));
        // (big-maps: 1,500 a side, a classic map's longest, plays; a room before it refused it)
        let long = json!({ "tiles": vec![json!("#.#"); 1500] });
        assert_eq!(map_limit_problem(&long), None);
        assert_eq!(map_limit_problem_with(&long, &V1), Some(("That map is too big: 1,300 by 1,300 at most.".into(), true)));
        // (the pieces' area rule: V1's only; now the features' bound holds them)
        let row = format!("#{}#", "o.".repeat(100));
        let pads = json!({ "tiles": [row.clone(), row.clone()] });
        assert_eq!(map_limit_problem(&pads), None);
        assert_eq!(map_limit_problem_with(&pads, &V1), Some(("Too many boosts, bombs and powerups: 160 at most on a map this size.".into(), false)));
        let feats = json!({ "tiles": vec![json!(format!("#{}#", "o".repeat(1000))); 17] });
        assert_eq!(map_limit_problem(&feats), Some(("Too many pieces: 16,384 at most.".into(), true)));
        let gates = json!({ "tiles": vec![json!(format!("#{}#", "g".repeat(1000))); 7] });
        assert_eq!(map_limit_problem(&gates), Some(("Too many holes, gates and bumpers: 6,144 at most.".into(), false)));
        // (tsoff8c-94: over a soft limit a custom game plays here, over the portal limits or a hard one it doesn't)
        let prow = format!("#{}#", "p.".repeat(40));
        let ports = json!({ "tiles": [prow.clone(), prow.clone()] });
        assert_eq!(map_limit_problem(&ports), None);
        assert!(!custom_map_refuses(&ports) && map_limit_problem_with(&ports, &V1).is_some());
        let many = json!({ "tiles": vec![json!(format!("#{}#", "p".repeat(1025)))] });
        assert_eq!(map_limit_problem(&many), Some(("Too many portals: 1,024 at most.".into(), false)));
        assert!(portals_over(&many) && custom_map_refuses(&many) && !custom_map_refuses(&pads) && custom_map_refuses(&wide));
        let pairs = json!({ "tiles": ["#####", "#rRo#", "#bBp#", "#####"], "portals": vec![json!([[1, 1], [2, 2]]); 1025] });
        assert!(portals_over(&pairs) && custom_map_refuses(&pairs));
        let spawns = json!({ "tiles": ["#####", "#rRo#", "#bBp#", "#####"], "spawnZones": vec![json!({ "team": 1, "x": 1, "y": 1, "r": 1 }); 1025] });
        assert_eq!(map_limit_problem(&spawns), Some(("Too many spawn spots: 1,024 at most.".into(), false)));
        assert!(!custom_map_refuses(&spawns));
        let mut b = TickBudget::default();
        let mut t = 0.0;
        let mut got = vec![];
        for _ in 0..(12 * 60) {
            t += 1000.0 / 60.0;
            if let Some(v) = b.add(30.0, t, true) {
                got.push(v);
            }
        }
        assert!(got.contains(&Verdict::Close));
        let mut b = TickBudget::default();
        assert!((0..(12 * 60)).filter_map(|k| b.add(30.0, k as f64 * 1000.0 / 60.0, false)).all(|v| v == Verdict::Warn));
    }
}
