//! W3's stand-ins for what bot_targets.rs calls that is not on main yet (delete each as it lands; the file with the
//! last; W4's plays and W5's snipes are real now: bot_plays.rs, bot_snipe.rs). Also the harness's oracle itself, and its
//! switch for W1's grabSeen and searchSpent (real outside the harness, answered from the log in it: their books span
//! calls the harness doesn't replay).
#![allow(unused_variables, clippy::too_many_arguments)]

use super::bot::{Assignment, Bot, Ctx, Target};
use serde_json::Value;
use std::cell::RefCell;

const NOT_YET: &str = "brain_rs: a W3 stand-in ran (w3_pending.rs): its owner's code has not landed";

// ---------- the oracle (harness B) ----------
#[derive(Default)]
pub struct Oracle {
    pub on: bool,
    pub log: Vec<Value>,
    pub pos: usize,
    pub fail: Option<String>,
}
thread_local! {
    pub static ORACLE: RefCell<Oracle> = RefCell::new(Oracle::default());
}
/// is the harness answering (only w3check.rs turns it on)
pub fn oracle_on() -> bool {
    ORACLE.with(|o| o.borrow().on)
}
pub fn oracle_fail(msg: String) {
    ORACLE.with(|o| {
        let mut o = o.borrow_mut();
        if o.fail.is_none() {
            o.fail = Some(msg);
        }
    });
}
/// entries the real code answers (W2's clearance, fields, routes, boost speeds and chase helpers, W1's jukeDir): passed
/// over
pub fn answered(e: &Value) -> bool {
    let k = e[0].as_str().unwrap_or("");
    k == "at" || k == "mat" || k == "links" || (k == "or" && !matches!(e[1].as_str(), Some("searchSpent" | "grabSeen"))) || (k == "bo" && matches!(e[1].as_str(), Some("routeCut" | "cutOnWay" | "pastMateCut" | "mateChasing" | "jukeDir" | "snipe" | "bombTrap" | "puClaim" | "puGuard" | "attack" | "defend" | "escortFor" | "grabSafety" | "padBlock" | "clearTarget")))
}
/// the next entry of the log, which must be of kind `kind` (and, with `name`, that name)
pub fn oracle_next(kind: &str, name: Option<&str>) -> Option<Value> {
    ORACLE.with(|o| {
        let mut o = o.borrow_mut();
        while o.pos < o.log.len() && answered(&o.log[o.pos]) {
            o.pos += 1;
        }
        let p = o.pos;
        match o.log.get(p).cloned() {
            Some(v) if v[0] == kind && name.map_or(true, |n| v[1] == n) => {
                o.pos += 1;
                Some(v)
            }
            other => {
                if o.fail.is_none() {
                    o.fail = Some(format!("asked {kind} {} at log entry {p}, the log has {}", name.unwrap_or(""), other.map(|v| v.to_string().chars().take(200).collect::<String>()).unwrap_or("nothing".into())));
                }
                None
            }
        }
    })
}
/// a number as the dump writes it
pub fn jnum(v: &Value) -> f64 {
    match v {
        Value::Bool(b) => *b as i32 as f64,
        _ => v.as_f64().unwrap_or_else(|| match v["n"].as_str() {
            Some("NaN") => f64::NAN,
            Some("Inf") => f64::INFINITY,
            Some("-Inf") => f64::NEG_INFINITY,
            Some("-0") => -0.0,
            _ => f64::NAN,
        }),
    }
}
fn truthy(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Null => false,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
        Value::Object(o) => o.get("u").is_none() && o.get("n").map_or(true, |n| n != "NaN" && n != "-0"),
        _ => true,
    }
}
/// a TS Target from the dump (a new identity: the TS object was made by the callee)
pub fn target_of(cx: &mut Ctx, v: &Value) -> Option<Target> {
    if v.is_null() || v.get("u").is_some() {
        return None;
    }
    Some(Target {
        x: jnum(&v["x"]),
        y: jnum(&v["y"]),
        slow: truthy(&v["slow"]),
        direct: truthy(&v["direct"]),
        l: v.get("l").filter(|l| l.get("u").is_none()).map(jnum),
        lined: truthy(&v["lined"]),
        uid: cx.books.uid(),
    })
}
/// a Bot method of another worker, answered from the log: its result, and the Bot's fields as the TS left them
fn bot_call(bot: &mut Bot, cx: &mut Ctx, name: &str) -> Value {
    match oracle_next("bo", Some(name)) {
        Some(e) => {
            bot_state_set(bot, &e[3], cx);
            e[2].clone()
        }
        None => Value::Null,
    }
}
fn or_call(name: &str) -> Value {
    oracle_next("or", Some(name)).map(|e| e[3].clone()).unwrap_or(Value::Null)
}

/// the Bot's fields W3's targets read and write, from the dump's state object (missing keys: left as they are)
pub fn bot_state_set(b: &mut Bot, st: &Value, cx: &mut Ctx) {
    use super::bot::{Job, Role, Xy};
    if st.is_null() {
        return;
    }
    let num = |k: &str| jnum(&st[k]);
    if let Some(j) = st.get("job") {
        b.job = if j.is_null() {
            None
        } else {
            let job = match j["job"].as_str().unwrap_or("") {
                "carry" => Job::Carry,
                "attack" => Job::Attack,
                "defend" => Job::Defend,
                "chase" => Job::Chase,
                "regrab" => Job::Regrab,
                "escort" => Job::Escort,
                "button" => Job::Button,
                _ => Job::Anti,
            };
            Some(Assignment { job, slot: jnum(&j["slot"]) as i32, btn: j.get("btn").and_then(|v| v.as_u64()).map(|v| v as usize), mark: j.get("mark").and_then(|v| v.as_u64()).map(|v| v as u8) })
        };
    }
    if let Some(r) = st.get("role") {
        b.role = if r == "defense" { Role::Defense } else { Role::Offense };
    }
    if st.get("noiseX").is_some() {
        b.noise_x = num("noiseX");
        b.noise_y = num("noiseY");
    }
    if st.get("waited").is_some() {
        b.waited = num("waited");
    }
    if let Some(h) = st.get("hover") {
        b.hover = if h.is_null() { None } else { Some(Xy { x: jnum(&h["x"]), y: jnum(&h["y"]) }) };
        b.hover_at = num("hoverAt") as i64;
    }
    if st.get("theirHeld").is_some() {
        b.their_held = st["theirHeld"].as_bool().unwrap_or(false);
        b.their_score = num("theirScore") as i32;
        b.ret_at = num("retAt") as i64;
        b.pg_done = num("pgDone") as i64;
    }
    if st.get("kiss").is_some() {
        b.kiss = st["kiss"].as_bool().unwrap_or(false);
        b.sack = st["sack"].as_bool().unwrap_or(false);
        b.clear = st["clear"].as_bool().unwrap_or(false);
        b.no_grab = st["noGrab"].as_i64().filter(|&v| v >= 0).map(|v| v as usize);
    }
    if let Some(c) = st.get("cutAt") {
        b.cut_at = if c.is_null() { None } else { Some((jnum(&c["x"]), jnum(&c["y"]), jnum(&c["t"]) as i64)) };
    }
    if let Some(s) = st.get("icSpot") {
        b.ic_spot = if s.is_null() || s.get("u").is_some() { None } else { Some((jnum(&s["x"]), jnum(&s["y"]), jnum(&s["t"]) as i64)) };
    }
    if let Some(s) = st.get("shadeWay") {
        b.shade_way = if s.is_null() {
            None
        } else {
            // (its zone: the guard zone's field, the one object the TS kept)
            let room = cx.room;
            let zone = s.get("zoneTeam").and_then(|t| t.as_u64()).and_then(|t| cx.data.field_to_zone(&room.map, t as u8));
            zone.map(|zone| super::bot::ShadeWay { cell: jnum(&s["cell"]) as i64, zone, route: s["route"].as_array().map(|a| a.iter().map(|v| jnum(v) as usize).collect()).unwrap_or_default() })
        };
    }
}

// (W4's puClaim, attack, defend, escortFor are real: bot_plays.rs; W5's snipe and bombTrap: bot_snipe.rs)
pub use super::bot_plays::PuOpt;

/// W1's grabSeen (bot_think.rs): the harness answers from the log (its books follow every tick's call in decide, which
/// the harness doesn't replay)
pub fn grab_seen(cx: &mut Ctx, fi: usize, id: u8) -> i64 {
    if oracle_on() {
        return jnum(&or_call("grabSeen")) as i64;
    }
    super::bot_think::grab_seen(cx.books, cx.room, Some(fi), id)
}
/// W1's searchSpent (bot_think.rs): the harness answers from the log (the route searches of the whole room count)
pub fn search_spent(cx: &mut Ctx, t: i64) -> f64 {
    if oracle_on() {
        return match oracle_next("or", Some("searchSpent")) {
            Some(x) => {
                if x[2][1].as_f64() != Some(t as f64) {
                    oracle_fail(format!("searchSpent({t}) where TS asked {}", x[2][1]));
                }
                jnum(&x[3])
            }
            None => f64::NAN,
        };
    }
    super::bot_think::search_spent(cx.books, cx.data, t)
}
