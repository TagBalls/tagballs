//! `tb-rooms brain-why <cases.jsonl> <out.tsv>`: TS-OFF stage 7's inventory. For every map a real game can put bots on
//! (server-rs/tools/brain-inventory-cases.ts writes them: the built-in maps, the league's, the day's generated maps and
//! the test maps standing for users' maps, each with the host rule sets the gate can be given), every bot level, it asks
//! the Rust brain's gate (world.rs plays_any) as a room's roster would (the level a mini-game caps to Elite, modebrain.rs
//! brain_bot_level), says whether a Rust room seats bots there at all (peopleonly.rs people_only_map: a people-only
//! mode has none, so nothing reaches a brain), and for each refusal finds why by taking things away from the map, the
//! rules or the level until the gate plays it: one thing alone, else two together, else the mode itself.
//! Reads only; no room, no brain is made.
use serde_json::{json, Value};
use std::fmt::Write as _;

const LEVELS: [&str; 5] = ["trainee", "rookie", "regular", "elite", "expert"];
/// map keys that are names and text, never a refusal's reason
const QUIET: [&str; 9] = ["id", "name", "author", "description", "links", "tags", "source", "art", "tiles"];

fn some(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
        Value::Bool(b) => *b,
        _ => true,
    }
}

fn level_for(def: &Value, l: &'static str) -> &'static str {
    // (modebrain.rs brain_bot_level: a mini-game's bots at Elite at most)
    if def["mode"].as_str() == Some("mini") && l == "expert" {
        "elite"
    } else {
        l
    }
}

fn plays(def: &Value, rules: &Value, level: &str) -> bool {
    let settings = json!({ "rules": rules });
    super::world::plays_any(def, &settings, &[level])
}

/// the map's kind, for grouping: gravity, layers, both or flat
pub fn kind_of(def: &Value) -> &'static str {
    let g = def["gravity"].as_f64().map_or(false, |g| g != 0.0) || def["gravity"].as_bool() == Some(true);
    let l = def["layers"].as_array().map_or(false, |a| !a.is_empty());
    match (g, l) {
        (true, true) => "grav+layers",
        (true, false) => "grav",
        (false, true) => "layers",
        _ => "flat",
    }
}

/// the ways to take one thing off a map: (name, the map without it)
pub(crate) fn takeaways(def: &Value) -> Vec<(String, Value)> {
    let mut out = vec![];
    let Some(o) = def.as_object() else { return out };
    for (k, v) in o {
        if QUIET.contains(&k.as_str()) || k == "mode" || k == "mini" || !some(v) {
            continue;
        }
        if k == "objects" {
            let kinds: std::collections::BTreeSet<String> = v.as_array().into_iter().flatten().filter_map(|o| o["kind"].as_str().map(String::from)).collect();
            for kind in kinds {
                let mut d = def.clone();
                let keep: Vec<Value> = v.as_array().unwrap().iter().filter(|o| o["kind"].as_str() != Some(&kind)).cloned().collect();
                d["objects"] = Value::Array(keep);
                out.push((format!("obj:{kind}"), d));
            }
            let lay: Vec<Value> = v.as_array().unwrap().iter().filter(|o| o["layer"].as_f64().unwrap_or(0.0) == 0.0).cloned().collect();
            if lay.len() != v.as_array().unwrap().len() {
                let mut d = def.clone();
                d["objects"] = Value::Array(lay);
                out.push(("obj:on-a-layer".to_string(), d));
            }
            continue;
        }
        if k == "layers" {
            let mut d = def.clone();
            d.as_object_mut().unwrap().remove("layers");
            out.push(("layers".to_string(), d));
            let lkeys: std::collections::BTreeSet<String> = v.as_array().into_iter().flatten().flat_map(|l| l.as_object().into_iter().flatten().filter(|(lk, lv)| !["kind", "name", "tiles"].contains(&lk.as_str()) && some(lv)).map(|(lk, _)| lk.clone())).collect();
            for lk in lkeys {
                let mut d = def.clone();
                for l in d["layers"].as_array_mut().unwrap() {
                    if let Some(m) = l.as_object_mut() {
                        m.remove(&lk);
                    }
                }
                out.push((format!("layer.{lk}"), d));
            }
            // (a layer's tiles past plain ones)
            let lchars: std::collections::BTreeSet<char> = v.as_array().into_iter().flatten().flat_map(|l| l["tiles"].as_array().into_iter().flatten().filter_map(|r| r.as_str()).flat_map(|s| s.chars().collect::<Vec<_>>())).filter(|c| !matches!(c, '.' | ' ' | '#')).collect();
            for c in lchars {
                let mut d = def.clone();
                for l in d["layers"].as_array_mut().unwrap() {
                    if let Some(rows) = l["tiles"].as_array_mut() {
                        for r in rows.iter_mut() {
                            if let Some(s) = r.as_str() {
                                *r = Value::String(s.replace(c, "."));
                            }
                        }
                    }
                }
                out.push((format!("layer.tile:{c}"), d));
            }
            continue;
        }
        let mut d = def.clone();
        d.as_object_mut().unwrap().remove(k);
        out.push((k.clone(), d));
    }
    // (the ground's tiles past plain floor and wall, each char at a time: a flag, a spawn or a goal tile taken off can
    // make a map no game, so a reason here is a hazard or piece tile)
    let chars: std::collections::BTreeSet<char> = def["tiles"].as_array().into_iter().flatten().filter_map(|r| r.as_str()).flat_map(|s| s.chars().collect::<Vec<_>>()).filter(|c| !matches!(c, '.' | ' ' | '#')).collect();
    for c in chars {
        let mut d = def.clone();
        if let Some(rows) = d["tiles"].as_array_mut() {
            for r in rows.iter_mut() {
                if let Some(s) = r.as_str() {
                    *r = Value::String(s.replace(c, "."));
                }
            }
        }
        out.push((format!("tile:{c}"), d));
    }
    out
}

/// why the gate refuses this map, these rules, this level ("" when it plays)
pub fn why(def: &Value, rules: &Value, level: &str) -> String {
    if plays(def, rules, level) {
        return String::new();
    }
    let mut parts: Vec<String> = vec![];
    // (the level: the same game at Elite)
    let lvl_ok = plays(def, rules, "elite");
    if lvl_ok {
        return format!("level:{level}");
    }
    // (the host's rules: the same game with none)
    let no_rules = json!({});
    let rules_some = rules.as_object().is_some_and(|r| !r.is_empty());
    if rules_some && plays(def, &no_rules, level) {
        let keys: Vec<String> = rules.as_object().unwrap().keys().cloned().collect();
        return format!("rule:{}", keys.join(","));
    }
    if rules_some && plays(def, &no_rules, "elite") {
        let keys: Vec<String> = rules.as_object().unwrap().keys().cloned().collect();
        return format!("rule:{}+level:{level}", keys.join(","));
    }
    let r = if rules_some { rules.clone() } else { no_rules.clone() };
    // (the map: one thing taken off; then with the rules off too)
    let tk = takeaways(def);
    for (name, d) in &tk {
        if plays(d, &r, level) || plays(d, &r, "elite") {
            parts.push(name.clone());
        }
    }
    if parts.is_empty() && rules_some {
        for (name, d) in &tk {
            if plays(d, &no_rules, level) || plays(d, &no_rules, "elite") {
                parts.push(format!("{name}+rules"));
            }
        }
    }
    if !parts.is_empty() {
        return format!("map:{}", parts.join("|"));
    }
    // (two things together; BRAIN_WHY_SHORT=1 skips it: the probe census's grafted maps, brain-gate-probe.py, where the
    // pairs' world builds cost most of a run)
    if std::env::var("BRAIN_WHY_SHORT").is_ok_and(|v| v == "1") {
        return format!("mode:{}{}{}/{}", def["mode"].as_str().unwrap_or("ctf"), if def["mini"].is_null() { "" } else { ":" }, def["mini"].as_str().unwrap_or(""), kind_of(def));
    }
    for i in 0..tk.len() {
        for j in i + 1..tk.len() {
            let d = take_both(def, &tk[i].0, &tk[j].0);
            if let Some(d) = d {
                if plays(&d, &no_rules, level) || plays(&d, &no_rules, "elite") {
                    parts.push(format!("{}+{}", tk[i].0, tk[j].0));
                }
            }
        }
    }
    if !parts.is_empty() {
        parts.truncate(6);
        return format!("map2:{}", parts.join("|"));
    }
    // (the mode itself on this kind of map)
    let mode = def["mode"].as_str().unwrap_or("ctf");
    let mini = def["mini"].as_str().unwrap_or("");
    format!("mode:{mode}{}{}/{}", if mini.is_empty() { "" } else { ":" }, mini, kind_of(def))
}

/// the map with two takeaways applied (each one's own way, the second on the first's result)
fn take_both(def: &Value, a: &str, b: &str) -> Option<Value> {
    let first = takeaways(def).into_iter().find(|(n, _)| n == a)?.1;
    let second = takeaways(&first).into_iter().find(|(n, _)| n == b)?.1;
    Some(second)
}

pub fn run(args: &[String]) {
    let (src, dst) = (&args[0], &args[1]);
    let text = std::fs::read_to_string(src).expect("cases");
    let mut out = String::from("key\tsrc\ttags\tmode\tmini\tkind\trules\tlevel\trust_bots\tplays\tmerge\twhy\n");
    let (mut n, mut refused) = (0u64, 0u64);
    for line in text.lines().filter(|l| !l.trim().is_empty()) {
        let c: Value = serde_json::from_str(line).expect("case");
        let def = &c["def"];
        let bots = !crate::room::peopleonly::people_only_map(def);
        let tags: Vec<&str> = c["tags"].as_array().into_iter().flatten().filter_map(|t| t.as_str()).collect();
        // (the map's own reason at each level, with no host rules: a rule set refused there too shares it)
        let none: Vec<String> = LEVELS.iter().map(|l| why(def, &json!({}), level_for(def, l))).collect();
        for rs in c["rules"].as_array().into_iter().flatten() {
            let rules = &rs["rules"];
            for (li, l) in LEVELS.iter().enumerate() {
                let lv = level_for(def, l);
                let p = plays(def, rules, lv);
                n += 1;
                let empty = rules.as_object().map_or(true, |r| r.is_empty());
                let w = if p {
                    String::new()
                } else {
                    refused += 1;
                    if empty || !none[li].is_empty() { none[li].clone() } else { why(def, rules, lv) }
                };
                let merge = super::world::merge_unproven_pub(def, &json!({ "rules": rules }), true);
                let _ = writeln!(
                    out,
                    "{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}",
                    c["key"].as_str().unwrap_or(""),
                    c["src"].as_str().unwrap_or(""),
                    tags.join(","),
                    def["mode"].as_str().unwrap_or("ctf"),
                    def["mini"].as_str().unwrap_or(""),
                    kind_of(def),
                    rs["name"].as_str().unwrap_or(""),
                    l,
                    bots as u8,
                    p as u8,
                    merge as u8,
                    w
                );
            }
        }
    }
    std::fs::write(dst, out).expect("write");
    eprintln!("{n} cells, {refused} refused");
}
