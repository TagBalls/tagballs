use super::consts::{KEY_DOWN, KEY_JUMP, KEY_LEFT, KEY_RIGHT, KEY_UP};
use serde_json::{json, Value};

/// games played degraded since the start, by reason (/healthz brainDegrade): at most CAP reasons, the rest as "other"
static COUNTS: std::sync::Mutex<Vec<(String, u64)>> = std::sync::Mutex::new(Vec::new());
const CAP: usize = 200;
pub fn count(why: &str) {
    let Ok(mut c) = COUNTS.lock() else { return };
    let key = if c.iter().any(|e| e.0 == why) || c.len() < CAP { why } else { "other" };
    match c.iter_mut().find(|e| e.0 == key) {
        Some(e) => e.1 += 1,
        None => c.push((key.to_string(), 1)),
    }
}
pub fn counts() -> Value {
    let c = COUNTS.lock().map(|c| c.clone()).unwrap_or_default();
    Value::Object(c.into_iter().map(|(k, n)| (k, Value::from(n))).collect())
}

/// whether a panic in a degraded copy's think can be caught here (not in the page's module: a panic there is a trap)
pub const CATCHES: bool = cfg!(not(target_arch = "wasm32"));
/// the reason counted when a degraded copy's think panicked and the floor took over (the room has said its line)
pub const PANIC_COPY: &str = "floor:panic-copy";

/// the line a room says once a map when its bots play degraded
pub const NOTE: &str = "Bots play a simpler game on this map.";

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Step {
    Rules,
    Map,
    Floor,
}

/// what the copy is made from for a refused game
pub struct Plan {
    pub step: Step,
    /// for the room's counter and its log: `rules:<keys>`, `map:<taken off>[;rules:<keys>]`, `floor:<the gate's why>`
    pub reason: String,
    pub def: Value,
    pub settings: Value,
}

fn plays(def: &Value, rules: &Value, levels: &[&str]) -> bool {
    let mut s = json!({});
    s["rules"] = rules.clone();
    super::world::plays_any(def, &s, levels)
}

/// the host rules the gate plays on this map, and the keys left out: every rule alone, then together; when the kept
/// ones don't play together, none (the bots think with every rule at its default)
pub fn keep_rules(def: &Value, rules: &Value, levels: &[&str]) -> (Value, Vec<String>) {
    let Some(r) = rules.as_object().filter(|r| !r.is_empty()) else { return (rules.clone(), vec![]) };
    if plays(def, rules, levels) {
        return (rules.clone(), vec![]);
    }
    let mut kept = serde_json::Map::new();
    let mut out = vec![];
    for (k, v) in r {
        let mut one = serde_json::Map::new();
        one.insert(k.clone(), v.clone());
        if plays(def, &Value::Object(one), levels) {
            kept.insert(k.clone(), v.clone());
        } else {
            out.push(k.clone());
        }
    }
    if !kept.is_empty() && !plays(def, &Value::Object(kept.clone()), levels) {
        out = r.keys().cloned().collect();
        kept.clear();
    }
    (Value::Object(kept), out)
}

/// takeaways the copy may be made without, least harm first; never gravity, the layers or the goal (the copy would
/// think on another kind of map: the floor is better than that)
fn rank(name: &str) -> Option<u8> {
    if name == "gravity" || name == "layers" || name == "goal" {
        return None;
    }
    Some(if name.starts_with("tile:") || name.starts_with("layer.tile:") {
        4
    } else if name == "obj:on-a-layer" {
        3
    } else if name.starts_with("obj:") {
        2
    } else if name.starts_with("layer.") {
        1
    } else {
        0
    })
}

/// how many takeaways the pairs are tried among
const PAIRS: usize = 12;

/// the map with one named takeaway applied (why.rs takeaways' names), None when the map has no such thing
fn apply(def: &Value, name: &str) -> Option<Value> {
    let mut d = def.clone();
    let swap = |rows: &mut Value, c: char| {
        if let Some(rows) = rows.as_array_mut() {
            for r in rows.iter_mut() {
                if let Some(s) = r.as_str() {
                    *r = Value::String(s.replace(c, "."));
                }
            }
        }
    };
    if let Some(kind) = name.strip_prefix("obj:") {
        let a = d["objects"].as_array_mut()?;
        let n = a.len();
        if kind == "on-a-layer" {
            a.retain(|o| o["layer"].as_f64().unwrap_or(0.0) == 0.0);
        } else {
            a.retain(|o| o["kind"].as_str() != Some(kind));
        }
        return (a.len() != n).then_some(d);
    }
    if let Some(c) = name.strip_prefix("layer.tile:").and_then(|c| c.chars().next()) {
        for l in d["layers"].as_array_mut()? {
            swap(&mut l["tiles"], c);
        }
        return Some(d);
    }
    if let Some(k) = name.strip_prefix("layer.") {
        for l in d["layers"].as_array_mut()? {
            if let Some(m) = l.as_object_mut() {
                m.remove(k);
            }
        }
        return Some(d);
    }
    if let Some(c) = name.strip_prefix("tile:").and_then(|c| c.chars().next()) {
        swap(&mut d["tiles"], c);
        return Some(d);
    }
    d.as_object_mut()?.remove(name).map(|_| d)
}

/// the nearest map the gate plays with no host rules: one thing off, two, or every setting, free object and layer
/// extra at once (tiles stay); None when none plays
fn nearest(def: &Value, levels: &[&str]) -> Option<(Value, String)> {
    let none = json!({});
    let mut tk: Vec<(u8, String, Value)> = super::why::takeaways(def).into_iter().filter_map(|(n, d)| rank(&n).map(|r| (r, n, d))).collect();
    tk.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));
    for (_, n, d) in &tk {
        if plays(d, &none, levels) {
            return Some((d.clone(), n.clone()));
        }
    }
    // (two together, among the PAIRS least harmful: a map with more kinds of things goes on to "all"; the plan is made
    // on the room's thread at a map's first roster, so its cost is bounded)
    let cap = tk.len().min(PAIRS);
    for i in 0..cap {
        for j in i + 1..cap {
            if let Some(d) = apply(&tk[i].2, &tk[j].1) {
                if plays(&d, &none, levels) {
                    return Some((d, format!("{}+{}", tk[i].1, tk[j].1)));
                }
            }
        }
    }
    // (everything but the tiles: each takeaway applied in turn on the result of the last)
    let mut d = def.clone();
    for (r, n, _) in &tk {
        if *r >= 4 {
            continue;
        }
        if let Some(next) = apply(&d, n) {
            d = next;
        }
    }
    if plays(&d, &none, levels) {
        return Some((d, "all".to_string()));
    }
    None
}

/// the plan for a game the gate refuses (the caller has asked plays_any: false)
pub fn plan(def: &Value, settings: &Value, levels: &[&str]) -> Plan {
    plan_near(def, settings, levels, &mut None)
}

/// plan() with the map's nearest kept between calls for one map and one set of levels (it does not read the rules):
/// the check asks for every rule set of a map
pub fn plan_near(def: &Value, settings: &Value, levels: &[&str], near: &mut Option<Option<(Value, String)>>) -> Plan {
    let floor = |why: String| Plan { step: Step::Floor, reason: format!("floor:{why}"), def: def.clone(), settings: settings.clone() };
    if !levels.iter().all(|l| super::world::level_ok(l)) {
        return floor("level".to_string());
    }
    let rules = &settings["rules"];
    let with = |r: Value| {
        let mut s = settings.clone();
        s["rules"] = r;
        s
    };
    if plays(def, &json!({}), levels) {
        let (kept, out) = keep_rules(def, rules, levels);
        return Plan { step: Step::Rules, reason: format!("rules:{}", out.join(",")), def: def.clone(), settings: with(kept) };
    }
    if near.is_none() {
        *near = Some(nearest(def, levels));
    }
    match near.clone().unwrap() {
        Some((d, what)) => {
            let (kept, out) = keep_rules(&d, rules, levels);
            let reason = if out.is_empty() { format!("map:{what}") } else { format!("map:{what};rules:{}", out.join(",")) };
            Plan { step: Step::Map, reason, def: d, settings: with(kept) }
        }
        // (the reason by the game's kind, for the counter: `floor:ctf/grav+layers`, `floor:mini:dungeon/layers`; why.rs's own
        // search is too slow for a room's thread)
        None => {
            let mode = def["mode"].as_str().unwrap_or("ctf");
            let mini = def["mini"].as_str().map_or(String::new(), |m| format!(":{m}"));
            floor(format!("{mode}{mini}/{}", super::why::kind_of(def)))
        }
    }
}

/// a bot of the floor brain
struct Mem {
    id: u8,
    /// where it was at the last look, and when
    x: f32,
    y: f32,
    at: u32,
    /// a heading of its own (keys) until this tick, after it was found not moving
    keys: u32,
    until: u32,
}

/// the floor brain: the roster's balls and each bot's last place; no map
#[derive(Default)]
pub struct Floor {
    /// (id, team, bot)
    balls: Vec<(u8, u8, bool)>,
    mem: Vec<Mem>,
    gravity: bool,
}

/// ticks between two looks at whether a bot moved, how far counts as moving (tiles), and how long a fresh heading lasts
const LOOK: u32 = 45;
const MOVED: f32 = 0.35;
const WANDER: u32 = 50;
/// ticks of play a bot of a nearer map's copy may press nothing without moving before the floor drives it (world.rs)
pub const IDLE: u32 = 300;
/// and for how long it then drives that bot wherever the copy presses nothing
pub const DRIVE: u32 = 900;
/// how near on one axis a target counts as reached on that axis (tiles)
const NEAR: f32 = 0.15;

impl Floor {
    pub fn roster(&mut self, m: &Value, def: &Value) {
        self.balls = m["balls"].as_array().into_iter().flatten().map(|b| (b["id"].as_u64().unwrap_or(0) as u8, b["team"].as_u64().unwrap_or(0) as u8, b["bot"].is_string())).collect();
        self.mem.retain(|m| self.balls.iter().any(|b| b.0 == m.id && b.2));
        if def.is_object() {
            self.gravity = def["gravity"].as_f64().map_or(def["gravity"] == true, |g| g != 0.0);
        }
    }

    /// every bot's keys for this state
    pub fn keys(&mut self, s: &super::world::StateMsg, rng: &mut super::rng::Rng) -> Vec<(u8, u32)> {
        let mut out = vec![];
        let team = |id: u8| self.balls.iter().find(|b| b.0 == id).map(|b| b.1);
        let bots: Vec<(u8, u8)> = self.balls.iter().filter(|b| b.2 && b.1 != 0).map(|b| (b.0, b.1)).collect();
        for (id, tm) in bots {
            let Some(me) = s.balls.iter().find(|b| b.id == id) else { continue };
            if me.flags & 1 == 0 {
                out.push((id, 0));
                continue;
            }
            // (the nearest live ball of another team; with none, of its own)
            let mut best: Option<(f32, f32, f32)> = None;
            for pass in 0..2 {
                for o in &s.balls {
                    if o.id == id || o.flags & 1 == 0 {
                        continue;
                    }
                    let other = team(o.id).is_some_and(|t| t != 0 && t != tm);
                    if other != (pass == 0) {
                        continue;
                    }
                    let d = (o.x - me.x) * (o.x - me.x) + (o.y - me.y) * (o.y - me.y);
                    if best.map_or(true, |b| d < b.0) {
                        best = Some((d, o.x, o.y));
                    }
                }
                if best.is_some() {
                    break;
                }
            }
            let mi = match self.mem.iter().position(|m| m.id == id) {
                Some(i) => i,
                None => {
                    self.mem.push(Mem { id, x: me.x, y: me.y, at: s.tick, keys: 0, until: 0 });
                    self.mem.len() - 1
                }
            };
            let m = &mut self.mem[mi];
            if s.tick.wrapping_sub(m.at) >= LOOK {
                let still = (me.x - m.x).abs() + (me.y - m.y).abs() < MOVED;
                (m.x, m.y, m.at) = (me.x, me.y, s.tick);
                if still {
                    // (a fresh heading: one of eight, drawn; on a side-view map with a jump)
                    let h = (rng.random() * 8.0) as u32 % 8;
                    let (dx, dy) = [(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)][h as usize];
                    m.keys = heading(dx as f32, dy as f32, 0.0) | if self.gravity { KEY_JUMP as u32 } else { 0 };
                    m.until = s.tick + WANDER;
                }
            }
            let k = if s.tick < m.until {
                m.keys
            } else {
                match best {
                    Some((_, x, y)) => heading(x - me.x, y - me.y, NEAR) | if self.gravity && y < me.y - 0.5 { KEY_JUMP as u32 } else { 0 },
                    None => 0,
                }
            };
            out.push((id, k));
        }
        out
    }
}

/// the arrow keys toward (dx, dy), an axis nearer than `near` left alone
fn heading(dx: f32, dy: f32, near: f32) -> u32 {
    let mut k = 0i64;
    if dx > near {
        k |= KEY_RIGHT;
    } else if dx < -near {
        k |= KEY_LEFT;
    }
    if dy > near {
        k |= KEY_DOWN;
    } else if dy < -near {
        k |= KEY_UP;
    }
    k as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn flat() -> Value {
        json!({ "id": "t", "mode": "ctf", "tiles": ["#######", "#r...b#", "#.....#", "#R...B#", "#######"] })
    }

    #[test]
    fn rules_step_keeps_what_the_gate_plays() {
        let def = flat();
        // (a rule the gate takes on a flag map and a name it has never heard)
        let rules = json!({ "respawn": 1, "noSuchRule": 3 });
        assert!(!plays(&def, &rules, &["elite"]));
        let p = plan(&def, &json!({ "rules": rules }), &["elite"]);
        assert_eq!(p.step, Step::Rules);
        assert_eq!(p.reason, "rules:noSuchRule");
        assert_eq!(p.settings["rules"], json!({ "respawn": 1 }));
        assert!(super::super::world::plays_any(&p.def, &p.settings, &["elite"]));
    }

    #[test]
    fn rules_untouched_when_the_gate_plays() {
        let def = flat();
        let rules = json!({ "respawn": 1 });
        let (kept, out) = keep_rules(&def, &rules, &["elite"]);
        assert_eq!(kept, rules);
        assert!(out.is_empty());
        let (kept, out) = keep_rules(&def, &Value::Null, &["elite"]);
        assert!(kept.is_null() && out.is_empty());
    }

    #[test]
    fn map_step_takes_a_modes_props_list_off() {
        let mut def = flat();
        def["mode"] = json!("infect");
        def["props"] = json!([{ "kind": "crate" }]);
        assert!(!plays(&def, &json!({}), &["elite"]));
        let p = plan(&def, &json!({}), &["elite"]);
        assert_eq!(p.step, Step::Map);
        assert_eq!(p.reason, "map:props");
        assert!(p.def["props"].is_null());
        assert!(super::super::world::plays_any(&p.def, &p.settings, &["elite"]));
    }

    /// an arena with a ceiling: the gate plays the shell test maps at every level, flag games, the
    /// modes and the mini-games (no bot reads the shell), so no plan; with no shell they played before too
    #[test]
    fn shell_maps_play() {
        let read = |f: &str| -> Value { serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{f}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap() };
        for f in [
            "fly-shell-mfloor", "fly-shell-tilt", "gap10-shell-ramps-ctf", "gap9-shell-ctf", "kick2-ctf-shell", "pads-ctf-shell", "lshell-ctf",
            "lshell-plane-ctf", "lshell-ramps-ctf", "gap10-shell-ctf-grav", "gap10-shell-ramps-grav", "lshell-grav-ctf", "gap9-shell-egg",
            "lshell-egg", "gap9-shell-rally", "lshell-rally", "gap9-shell-infect", "lshell-infect", "gap10-shell-infect-grav",
            "gap10-shell-race-grav", "pc1-shell-hockey", "lshell-hockey", "pc1-shell-keepaway", "pc1-shell-volley",
        ] {
            let def = read(f);
            assert!(def["shell"].is_object(), "{f}");
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(plays(&def, &json!({}), &[l]), "{f} {l}");
            }
        }
    }

    #[test]
    fn floor_for_an_unknown_level_and_an_unknown_mode() {
        let p = plan(&flat(), &json!({}), &["godlike"]);
        assert_eq!((p.step, p.reason.as_str()), (Step::Floor, "floor:level"));
        let mut def = flat();
        def["mode"] = json!("nosuchmode");
        let p = plan(&def, &json!({}), &["elite"]);
        assert_eq!(p.step, Step::Floor);
    }

    /// a World a host asked the degrade of plays a refused map's roster and says why once; one that was not asked
    /// refuses it as before (the harnesses, the goldens, the bench)
    #[test]
    fn world_takes_a_refused_roster_only_when_asked() {
        use super::super::world::World;
        let read = |f: &str| -> Value { serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{f}", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap() };
        let balls = json!([{ "id": 1, "team": 1, "name": "a", "bot": "elite" }, { "id": 2, "team": 2, "name": "b", "bot": "elite" }]);
        let script = |mut d: Value| {
            d["props"] = json!([{ "kind": "crate" }]);
            d
        };
        let nomode = |mut d: Value| {
            d["mode"] = json!("nosuchmode");
            d
        };
        for (f, def, want) in [("gap9-shell-infect.json, a props list", script(read("gap9-shell-infect.json")), "map:props"), ("lgrav-haz-ctf.json as a mode no brain has", nomode(read("lgrav-haz-ctf.json")), "floor:nosuchmode/grav+layers")] {
            let roster = json!({ "t": "roster", "map": def, "settings": {}, "balls": balls }).to_string();
            let mut w = World::new(1);
            w.on_message(true, roster.as_bytes());
            assert!(!w.ok && w.degrade.is_none(), "{f}: not asked, refused as before");
            let mut w = World::new(1);
            w.degrade_on = true;
            w.on_message(true, roster.as_bytes());
            assert!(w.ok, "{f}");
            assert_eq!(w.degrade_take().as_deref(), Some(want), "{f}");
            assert_eq!(w.degrade_take(), None, "{f}: said once");
            assert_eq!(w.floor.is_some(), want.starts_with("floor:"), "{f}");
        }
        // (a map the gate plays: the same World either way, no degrade)
        let def = read("gap9-shell-ctf.json");
        let mut plain = def.clone();
        plain.as_object_mut().unwrap().remove("shell");
        let roster = json!({ "t": "roster", "map": plain, "settings": {}, "balls": balls }).to_string();
        let mut w = World::new(1);
        w.degrade_on = true;
        w.on_message(true, roster.as_bytes());
        assert!(w.ok && w.degrade.is_none() && w.floor.is_none());
        // (after a panic: the floor for that map, a full brain again at the next)
        let mut w = World::new_floor(1, plain["id"].as_str().unwrap());
        w.on_message(true, roster.as_bytes());
        assert_eq!(w.degrade_take().as_deref(), Some("floor:panic"));
        let mut other = plain.clone();
        other["id"] = json!("another");
        w.on_message(true, json!({ "t": "roster", "map": other, "settings": {}, "balls": balls }).to_string().as_bytes());
        assert!(w.ok && w.floor.is_none() && w.degrade.is_none());
    }

    #[test]
    fn floor_bots_chase_and_never_stand_for_good() {
        use super::super::world::{decode_state, encode_state_for_test};
        let mut f = Floor::default();
        let roster = json!({ "balls": [{ "id": 1, "team": 1, "bot": "elite" }, { "id": 2, "team": 2 }, { "id": 3, "team": 1, "bot": "elite" }] });
        f.roster(&roster, &flat());
        let mut rng = super::super::rng::Rng::new(7);
        // (bot 1 left of the person: Right; bot 3 below: Up)
        let s = decode_state(&encode_state_for_test(10, &[(1, 1.0, 2.0, true), (2, 5.0, 2.0, true), (3, 5.0, 4.0, true)])).unwrap();
        let k = f.keys(&s, &mut rng);
        assert_eq!(k, vec![(1, KEY_RIGHT as u32), (3, KEY_UP as u32)]);
        // (not moving for a look: a heading of its own, never none, while it lasts)
        let mut seen = 0;
        for t in 11..400u32 {
            let s = decode_state(&encode_state_for_test(t, &[(1, 5.0, 2.0, true), (2, 5.0, 2.0, true), (3, 5.0, 4.0, false)])).unwrap();
            let k = f.keys(&s, &mut rng);
            assert_eq!(k[1], (3, 0), "a popped bot presses nothing");
            if k[0].1 != 0 {
                seen += 1;
            }
        }
        assert!(seen > 150, "a bot on its target takes headings of its own: {seen}");
    }
}
