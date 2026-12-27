//! A group's custom game while its group lives on (the group lobby: shared/lobbyUnifyLive.ts, groups.ts with World's
//! group hooks), as room.ts plays them: the leader's tried map switches the lobby (groupMap), the leader's settings
//! mid-game, the ones safe now at once and the rest at the next game or when the lobby opens again (groupSettings,
//! groupNextApply, shared/groupNext.ts), the co-leaders' host controls (groupCoHosts) and the group's map queue
//! (groupQueue, planQueueNext, queueTake, queueSkip, shared/mapQueue.ts): the queue's next map loads ahead (World's
//! `map/<id>` for one this room doesn't hold) and plays after each game, each roster entry's own settings applied as
//! the host would set them. World reaches the room with /__host/group-map, group-queue, group-settings and
//! group-cohosts (net.rs, the host key; the bodies as gameRoom.ts's /__internal paths take them), each answered as the
//! Durable Object answers (`host_call`: None is its 409). A queued map this room can't play leaves the queue, as a
//! map gone or of a mode a custom game doesn't play does on the Node room.
use super::custom::{cut16, MapFor};
use super::*;
use serde_json::{json, Map, Value};

/// mapQueue.ts MAP_QUEUE_MAX and constants.ts MAX_PLAYERS_PER_TEAM (cleanQueueSettings' team size)
const MAP_QUEUE_MAX: usize = 50;
const MAX_PLAYERS_PER_TEAM: f64 = 12.0;

/// mapQueue.ts MapQueueItem as the room keeps it: the map, its name and mode from when it was added, its own settings
#[derive(Debug, Clone)]
pub struct QueueItem {
    pub map_id: String,
    pub name: String,
    pub mode: Option<String>,
    pub settings: Option<Value>,
}
/// Room.mq: the queue, Loop, the entry playing now (-1: the lobby's own map, before the queue), the leader's account
#[derive(Debug, Clone)]
pub struct MapQueue {
    pub maps: Vec<QueueItem>,
    pub looped: bool,
    pub at: i64,
    pub by: Option<i64>,
}
/// Room.mqNext: the entry after `at`, its map once loaded (in the catalog), and the ask that loads it
#[derive(Debug, Clone)]
pub struct QueueNext {
    pub i: usize,
    pub id: String,
    pub ready: bool,
    pub ask: u32,
}
#[derive(Default, Debug)]
pub struct GroupLive {
    pub mq: Option<MapQueue>,
    pub next: Option<QueueNext>,
    /// Room.groupNext: the leader's changes waiting for the next game; groupApplied: how often they went on
    pub waiting: Map<String, Value>,
    pub applied: u32,
}

/// mapQueue.ts isQueueMapId
fn queue_map_id(x: &Value) -> Option<&str> {
    let s = x.as_str()?;
    ((1..=40).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') && !s.starts_with("test-")).then_some(s)
}
/// mapQueue.ts QUEUE_MODES
fn queue_mode(m: &str) -> bool {
    matches!(m, "ctf" | "nf" | "rally" | "egg" | "gravity")
}
/// queueOf(def) in QUEUE_MODES (maps/queues.ts: a gravity map's queue is gravity, else its mode)
fn def_queue_ok(def: &Value) -> bool {
    let q = if def["gravity"].as_bool() == Some(true) || def["gravity"].as_f64().map_or(false, |g| g != 0.0) { "gravity" } else { def["mode"].as_str().unwrap_or("") };
    queue_mode(q)
}
/// mapQueue.ts queueNextIndex: the entry after `at` (-1: before the first), or -1 when it's used up
pub fn queue_next_index(n: usize, at: i64, looped: bool) -> i64 {
    if n == 0 {
        return -1;
    }
    let i = at.max(-1) + 1;
    if (i as usize) < n {
        return i;
    }
    if looped { 0 } else { -1 }
}
/// String(x ?? '') as JavaScript writes the plain values a name may be
pub(crate) fn js_string(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Bool(b) => b.to_string(),
        Value::Number(_) => js_num(v.as_f64().unwrap_or(0.0)),
        Value::Array(a) => a.iter().map(|x| if x.is_null() { String::new() } else { js_string(x) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}
/// mapQueue.ts cleanQueueSettings: a roster entry's settings (None when there's nothing in it)
pub fn clean_queue_settings(input: &Value) -> Option<Value> {
    let s = input.as_object()?;
    let num = |k: &str, lo: f64, hi: f64| s.get(k).and_then(|v| v.as_f64()).filter(|v| v.is_finite()).map(|v| json!(js_round(v).clamp(lo, hi) as i64));
    let mut out = Map::new();
    for (k, lo, hi) in [("timeLimitMin", 1.0, 30.0), ("capLimit", 0.0, 20.0), ("mercy", 0.0, 10.0), ("teamSize", 1.0, MAX_PLAYERS_PER_TEAM), ("flagReset", 0.0, 15.0)] {
        if let Some(v) = num(k, lo, hi) {
            out.insert(k.into(), v);
        }
    }
    if let Some(b) = s.get("bots").and_then(|v| v.as_bool()) {
        out.insert("bots".into(), json!(b));
    }
    if let Some(l @ ("rookie" | "regular" | "elite" | "expert")) = s.get("botLevel").and_then(|v| v.as_str()) {
        out.insert("botLevel".into(), json!(l));
    }
    if let Some(g @ ("new" | "classic")) = s.get("gravityStyle").and_then(|v| v.as_str()) {
        out.insert("gravityStyle".into(), json!(g));
    }
    if let Some(r) = s.get("rules") {
        out.insert("rules".into(), Value::Object(super::rules::clean_rules(r)));
    }
    (!out.is_empty()).then_some(Value::Object(out))
}
/// groupNext.ts applyRulesPatch: each rule's new value, null back to the default
fn apply_rules_patch(rules: &Value, patch: &Value) -> Value {
    let mut out = rules.as_object().cloned().unwrap_or_default();
    if let Some(p) = patch.as_object() {
        for (k, v) in p {
            if v.is_null() {
                out.shift_remove(k);
            } else {
                out.insert(k.clone(), v.clone());
            }
        }
    }
    Value::Object(out)
}
/// a patch with something in it (has)
fn has(v: Option<&Value>) -> bool {
    v.and_then(|x| x.as_object()).map_or(false, |o| !o.is_empty())
}
/// JavaScript's truthiness for a patch's rules (an object, or null and missing)
fn truthy(v: Option<&Value>) -> bool {
    v.map_or(false, msgs::truthy)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// World's call on a group's custom game (gameRoom.ts /__internal/group-map, group-queue, group-settings,
    /// group-cohosts, by its code): its answer's body, or None (the Durable Object's 409: not here, or refused)
    pub fn host_call(&mut self, what: &str, b: &Value) -> Option<Value> {
        let ok = |r: bool| r.then(|| json!("ok"));
        match what {
            "group-map" => {
                let def = b["def"].clone();
                if !def.is_object() {
                    return None;
                }
                let by = cut16(&js_string(&b["by"]), 40);
                ok(self.group_map(&def, &by))
            }
            "group-queue" => ok(self.group_queue(&b["queue"])),
            "group-settings" => self.group_settings(&b["patch"]),
            "group-cohosts" => ok(self.group_cohosts(&b["keys"])),
            // (a group playtest's draft from its editing session: playtest.rs)
            "playtest-map" => self.playtest_call(b),
            _ => None,
        }
    }

    /// Room.groupMap: the leader tried a suggested map, the switch the host makes from the lobby (warm-up only); a single
    /// map ends ticked maps. One this room can't play isn't switched to (the group's page says it was picked instead).
    pub(crate) fn group_map(&mut self, def: &Value, by: &str) -> bool {
        // (a sandbox: its map now, sandbox.rs)
        if self.sandbox.is_some() {
            let Ok(id) = self.custom_admit(def) else { return false };
            self.sandbox_use_map(&id, by);
            return true;
        }
        if !self.is_private || self.phase != PHASE_WARMUP {
            return false;
        }
        if def["id"] == self.map_def["id"] {
            return true;
        }
        let Ok(id) = self.custom_admit(def) else { return false };
        if self.custom.lists.list.as_ref().map_or(false, |l| l.pool) || self.custom.lists.wait {
            self.set_list(None, false);
        }
        self.change_map(&id);
        self.balance_bots();
        let name = self.map_def["name"].as_str().unwrap_or("").to_string();
        self.system(&format!("{by} switched the map to {name}."), None);
        self.admin.room_dirty = true;
        true
    }

    /// Room.groupCoHosts: the group's co-leaders by player key (the whole set each time it changes)
    pub(crate) fn group_cohosts(&mut self, keys: &Value) -> bool {
        let Some(a) = keys.as_array().filter(|_| self.is_private) else { return false };
        let mut out: Vec<String> = vec![];
        for k in a.iter().filter_map(|k| k.as_str()).filter(|k| k.encode_utf16().count() <= 50).take(20) {
            if !out.iter().any(|o| o == k) {
                out.push(k.to_string());
            }
        }
        self.custom.co_hosts = out;
        true
    }

    /// Room.groupSettings: the leader's change while this game is on (`now` at once, `next` waiting), or everything at
    /// once in the lobby; never a cup match or a scrim, which keep their own settings
    pub(crate) fn group_settings(&mut self, input: &Value) -> Option<Value> {
        if !self.is_private || self.is_match() || self.sandbox.is_some() || !input.is_object() {
            return None;
        }
        let (now, next) = (input.get("now"), input.get("next"));
        if self.phase == PHASE_WARMUP {
            let mut all = Map::new();
            for p in [next, now].into_iter().flatten().filter(|p| has(Some(p))) {
                for (k, v) in p.as_object().unwrap() {
                    all.insert(k.clone(), v.clone());
                }
            }
            let (nr, wr) = (now.and_then(|n| n.get("rules")), next.and_then(|n| n.get("rules")));
            if has(now) && has(next) && (truthy(nr) || truthy(wr)) {
                let mut r = Map::new();
                for x in [wr, nr].into_iter().flatten().filter_map(|x| x.as_object()) {
                    for (k, v) in x {
                        r.insert(k.clone(), v.clone());
                    }
                }
                all.insert("rules".into(), Value::Object(r));
            }
            if !self.group.waiting.is_empty() {
                self.group_next_apply();
            }
            if !all.is_empty() {
                self.group_apply(&Value::Object(all), false);
            }
        } else {
            if has(now) {
                self.group_apply(now.unwrap(), true);
            }
            if has(next) {
                let next = next.unwrap().as_object().unwrap();
                let rules = (truthy(next.get("rules")) || truthy(self.group.waiting.get("rules"))).then(|| {
                    let mut r = Map::new();
                    for x in [self.group.waiting.get("rules"), next.get("rules")].into_iter().flatten().filter_map(|x| x.as_object()) {
                        for (k, v) in x {
                            r.insert(k.clone(), v.clone());
                        }
                    }
                    Value::Object(r)
                });
                for (k, v) in next {
                    self.group.waiting.insert(k.clone(), v.clone());
                }
                if let Some(r) = rules {
                    self.group.waiting.insert("rules".into(), r);
                }
            }
        }
        Some(json!({ "pending": self.group.waiting.keys().collect::<Vec<_>>(), "applied": self.group.applied }))
    }
    /// Room.groupApply: a group change as the host would make it; live: mid-game, so rules retune at once
    fn group_apply(&mut self, patch: &Value, live: bool) {
        let Some(p) = patch.as_object() else { return };
        let mut s = Map::new();
        for (k, v) in p.iter().filter(|(k, _)| !matches!(k.as_str(), "rules" | "minPing" | "switching" | "mapId")) {
            s.insert(k.clone(), v.clone());
        }
        if let Some(v) = p.get("minPing") {
            s.insert("minPing".into(), if v.is_null() { json!(0) } else { v.clone() });
        }
        if let Some(v) = p.get("switching") {
            s.insert("switching".into(), if v.is_null() { json!("fair") } else { v.clone() });
        }
        let full = truthy(p.get("rules")).then(|| apply_rules_patch(&self.settings["rules"], &p["rules"]));
        if let (Some(f), false) = (&full, live) {
            s.insert("rules".into(), f.clone());
        }
        if let Some(id) = p.get("mapId").and_then(|m| m.as_str()).filter(|m| Some(*m) != self.map_def["id"].as_str()) {
            // (the lobby switches as the host's pick does; a restart going on takes it straight away)
            if self.phase == PHASE_WARMUP {
                s.insert("mapId".into(), json!(id));
            } else if self.next.catalog.contains_key(id) {
                let id = id.to_string();
                self.change_map(&id);
            }
        }
        self.apply_as_host(&Value::Object(s));
        if let (Some(f), true) = (full, live) {
            self.set_rules(f.as_object().cloned().unwrap_or_default());
            self.admin.room_dirty = true;
        }
    }
    /// Room.groupNextApply: the next game (or the lobby again): the group's waiting changes go on
    pub(crate) fn group_next_apply(&mut self) {
        if self.group.waiting.is_empty() {
            return;
        }
        let next = Value::Object(std::mem::take(&mut self.group.waiting));
        self.group.applied += 1;
        self.group_apply(&next, false);
        self.system("The group\u{2019}s new settings are on.", None);
    }

    /// Room.groupQueue: the group sets its map queue (cleaned again here). Replacing it keeps the place: the entry
    /// playing now, found again by its map near where it was (or, when it's gone, the entry that took its place comes
    /// next). Public games never take one.
    pub(crate) fn group_queue(&mut self, input: &Value) -> bool {
        if !self.is_private {
            return false;
        }
        let q = if input.is_object() { input.clone() } else { json!({}) };
        let maps: Vec<QueueItem> = q["maps"].as_array().map_or(vec![], |a| {
            a.iter().filter_map(|x| {
                let id = queue_map_id(&x["mapId"])?.to_string();
                let mode = x["mode"].as_str().filter(|m| queue_mode(m)).map(String::from);
                let settings = clean_queue_settings(&x["settings"]);
                let name = cut16(&js_string(&x["name"]).split_whitespace().collect::<Vec<_>>().join(" "), 40);
                Some(QueueItem { name: if name.is_empty() { id.clone() } else { name }, map_id: id, mode, settings })
            }).take(MAP_QUEUE_MAX).collect()
        });
        let old = self.group.mq.take();
        if maps.is_empty() {
            self.group.next = None;
        } else {
            let mut at = -1;
            if let Some(o) = old.as_ref().filter(|o| o.at >= 0) {
                let was = o.maps.get(o.at as usize).map(|m| m.map_id.clone());
                if maps.get(o.at as usize).map(|m| m.map_id.clone()) == was {
                    at = o.at;
                } else {
                    let mut best: i64 = -1;
                    for (i, m) in maps.iter().enumerate() {
                        let i = i as i64;
                        if Some(&m.map_id) == was.as_ref() && (best < 0 || (i - o.at).abs() < (best - o.at).abs()) {
                            best = i;
                        }
                    }
                    at = if best >= 0 { best } else { o.at.min(maps.len() as i64) - 1 };
                }
            }
            let by = q["by"].as_f64().filter(|b| b.fract() == 0.0 && b.is_finite()).map(|b| b as i64).or(old.as_ref().and_then(|o| o.by));
            self.group.mq = Some(MapQueue { maps, looped: msgs::truthy(&q["loop"]), at, by });
            self.plan_queue_next();
        }
        self.queue_moved();
        true
    }
    /// the group's map queue and the leader's waiting changes, for a room moving to another server (room-handoff,
    /// carry.rs custom_carry)
    pub(crate) fn queue_carry(&self) -> Value {
        let mq = self.group.mq.as_ref().map_or(Value::Null, |q| {
            let maps: Vec<Value> = q.maps.iter().map(|m| json!({ "mapId": m.map_id, "name": m.name, "mode": m.mode, "settings": m.settings })).collect();
            json!({ "maps": maps, "loop": q.looped, "at": q.at, "by": q.by })
        });
        json!({ "mq": mq, "waiting": Value::Object(self.group.waiting.clone()) })
    }
    /// queue_carry's queue back on a moved room, at the entry it was on, its next map planned (from World when this room
    /// doesn't hold it); the leader's waiting changes kept for the next game
    pub(crate) fn queue_restore(&mut self, v: &Value) {
        if let Some(w) = v["waiting"].as_object() {
            self.group.waiting = w.clone();
        }
        let q = &v["mq"];
        let Some(a) = q["maps"].as_array() else { return };
        let maps: Vec<QueueItem> = a.iter().filter_map(|x| {
            let id = queue_map_id(&x["mapId"])?.to_string();
            let mode = x["mode"].as_str().filter(|m| queue_mode(m)).map(String::from);
            let name = cut16(&js_string(&x["name"]), 40);
            Some(QueueItem { name: if name.is_empty() { id.clone() } else { name }, map_id: id, mode, settings: clean_queue_settings(&x["settings"]) })
        }).take(MAP_QUEUE_MAX).collect();
        if maps.is_empty() {
            return;
        }
        let at = q["at"].as_i64().filter(|x| *x >= -1 && *x < maps.len() as i64).unwrap_or(-1);
        let by = q["by"].as_i64();
        self.group.mq = Some(MapQueue { maps, looped: q["loop"] == true, at, by });
        self.plan_queue_next();
    }
    /// Room.planQueueNext: the queue's next entry, loaded ahead (World's map for one this room doesn't hold)
    fn plan_queue_next(&mut self) {
        let Some(q) = self.group.mq.as_ref() else {
            self.group.next = None;
            return;
        };
        let i = queue_next_index(q.maps.len(), q.at, q.looped);
        if i < 0 {
            self.group.next = None;
            return;
        }
        let i = i as usize;
        let id = q.maps[i].map_id.clone();
        let by = q.by;
        let ready = self.next.catalog.get(&id).map_or(false, |e| def_queue_ok(&e.map));
        self.custom.ask_n += 1;
        let ask = self.custom.ask_n;
        self.group.next = Some(QueueNext { i, id: id.clone(), ready, ask });
        if ready {
            return;
        }
        let user = by.or_else(|| self.players.iter().find(|p| p.id == self.next.host_id && p.bot.is_none()).and_then(|p| p.ext.user_id));
        self.custom_fetch(&id, user, MapFor::Queue { ask });
    }
    /// the queue's next map from World: kept when this game plays it, else out of the queue
    pub(crate) fn queue_next_answer(&mut self, ask: u32, def: Option<Value>) {
        let Some(n) = self.group.next.clone().filter(|n| n.ask == ask) else { return };
        if self.group.mq.is_none() {
            return;
        }
        let ok = def.filter(|d| def_queue_ok(d)).map_or(false, |d| self.custom_admit(&d).map_or(false, |id| id == n.id));
        if ok {
            if let Some(x) = self.group.next.as_mut() {
                x.ready = true;
            }
        } else {
            // (gone, or not a map this game can play: out of this game's queue)
            let q = self.group.mq.as_mut().unwrap();
            q.maps.remove(n.i);
            if q.maps.is_empty() {
                self.group.mq = None;
                self.group.next = None;
            } else {
                if q.at >= n.i as i64 {
                    q.at -= 1;
                }
                self.plan_queue_next();
            }
        }
        self.queue_moved();
    }
    /// Room.queueTake: the queue's next map for the next game, moving the queue on to it (its entry's settings applied
    /// as the host would set them, before the map loads); None when it has none or it's still loading
    pub(crate) fn queue_take(&mut self) -> Option<String> {
        let n = self.group.next.clone().filter(|n| n.ready)?;
        self.group.mq.as_ref()?;
        let own = self.group.mq.as_ref().and_then(|q| q.maps.get(n.i)).and_then(|m| m.settings.clone());
        if let Some(own) = own {
            self.apply_as_host(&own);
        }
        if let Some(q) = self.group.mq.as_mut() {
            q.at = n.i as i64;
        }
        self.plan_queue_next();
        self.queue_moved();
        Some(n.id)
    }
    /// the 'queueSkip' message: the host passes the queue's next map over for the one after it
    pub(crate) fn queue_skip(&mut self, i: usize) {
        let Some(n) = self.group.next.clone() else { return };
        if !self.is_private || !self.hosts(i) || !(self.phase == PHASE_ENDED || self.phase == PHASE_WARMUP) {
            return;
        }
        if let Some(q) = self.group.mq.as_mut() {
            q.at = n.i as i64;
        }
        self.plan_queue_next();
        self.queue_moved();
        let name = self.group.mq.as_ref().and_then(|q| q.maps.get(n.i)).map_or_else(|| "a map".to_string(), |m| m.name.clone());
        let pname = self.players[i].name.clone();
        self.system(&format!("{pname} skipped {name}."), None);
    }
    /// Room.queueMoved: everyone sees it (the end screen's next map follows the queue: queue_next_name)
    fn queue_moved(&mut self) {
        self.admin.room_dirty = true;
    }
    /// the queue's next map's name when it is loaded (the end screen's, before a list's)
    pub(crate) fn queue_next_name(&self) -> Option<Value> {
        let n = self.group.next.as_ref().filter(|n| n.ready)?;
        self.next.catalog.get(&n.id).map(|e| e.map["name"].clone())
    }
    /// Room.queueView, for info()'s settings
    pub(crate) fn queue_view(&self, s: &mut Value) {
        let Some(q) = &self.group.mq else { return };
        let maps: Vec<Value> = q.maps.iter().map(|m| {
            let mut v = json!({ "mapId": m.map_id, "name": m.name });
            if let Some(md) = &m.mode {
                v["mode"] = json!(md);
            }
            v
        }).collect();
        s["queue"] = json!({ "maps": maps, "loop": q.looped, "at": q.at, "next": self.group.next.as_ref().map_or(-1, |n| n.i as i64) });
    }
    /// the settings a group's calls change and the map queue, as info()'s settings show them (the compare's check);
    /// from `of` (the TypeScript room's) when given, else this room's
    pub fn group_view(&self, of: Option<&Value>) -> Value {
        let mut mine = self.settings.clone();
        self.queue_view(&mut mine);
        let s = of.unwrap_or(&mine);
        let mut out = json!({});
        for k in ["queue", "timeLimitMin", "capLimit", "mercy", "teamSize", "bots", "botLevel", "flagReset", "gravityStyle", "switching", "listed", "rules"] {
            out[k] = s[k].clone();
        }
        out
    }
    /// summarize's queueSpot and groupApplied (the group page: where the queue is, and its "changes next game" chip)
    pub(crate) fn group_summary(&self, s: &mut Value) {
        if let Some(q) = &self.group.mq {
            s["queueSpot"] = json!({ "at": q.at, "next": self.group.next.as_ref().map_or(-1, |n| n.i as i64) });
        }
        if self.is_private && self.group.applied > 0 {
            s["groupApplied"] = json!(self.group.applied);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn queue_bits() {
        assert_eq!(queue_next_index(0, -1, true), -1);
        assert_eq!(queue_next_index(3, -1, false), 0);
        assert_eq!(queue_next_index(3, 2, false), -1);
        assert_eq!(queue_next_index(3, 2, true), 0);
        assert!(queue_map_id(&json!("harbor")).is_some() && queue_map_id(&json!("test-abc")).is_none() && queue_map_id(&json!("a b")).is_none());
        assert_eq!(clean_queue_settings(&json!({ "timeLimitMin": 40, "capLimit": 2.5, "bots": true, "botLevel": "x" })), Some(json!({ "timeLimitMin": 30, "capLimit": 3, "bots": true })));
        assert_eq!(clean_queue_settings(&json!({ "botLevel": "x" })), None);
        assert_eq!(apply_rules_patch(&json!({ "a": 1, "b": 2 }), &json!({ "a": null, "c": 3 })), json!({ "b": 2, "c": 3 }));
        assert_eq!(js_string(&json!(5)), "5");
    }
}
