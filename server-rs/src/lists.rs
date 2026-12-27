use super::custom::MapFor;
use super::*;
use serde_json::{json, Value};

/// protocol.ts POOL_MAX
const POOL_MAX: usize = 50;
/// room.ts CUSTOM_QUEUES (maps/queues.ts queueOf: a gravity map's queue is gravity, else its mode)
const CUSTOM_QUEUES: [&str; 5] = ["ctf", "nf", "rally", "egg", "gravity"];

/// the list being played: its id, name, maps, shuffled, its play order and the current map's place in it (-1 none),
/// ticked maps (pool)
#[derive(Debug, Clone)]
pub struct MapList {
    pub id: String,
    pub name: String,
    pub maps: Vec<String>,
    pub shuffle: bool,
    pub order: Vec<String>,
    pub pos: i64,
    pub pool: bool,
}
/// the map after this one: its id, place and the order it's in, loaded (in the catalog), the ask that loads it
#[derive(Debug, Clone)]
pub struct ListNext {
    pub id: String,
    pub pos: usize,
    pub order: Vec<String>,
    pub ready: bool,
    pub ask: u32,
}
/// ticked maps loading: their ids, each one's answer (None: not yet; Ok: the map; Err: the refusal), shuffled, who
#[derive(Debug, Clone)]
pub struct PoolLoad {
    pub seq: u32,
    pub ids: Vec<String>,
    pub got: Vec<Option<Result<String, String>>>,
    pub shuffle: bool,
    pub pid: u8,
    pub joined: u32,
}
#[derive(Default, Debug)]
pub struct Lists {
    pub list: Option<MapList>,
    pub next: Option<ListNext>,
    /// ticked maps' turn (a newer pick, list or single map wins), loading
    pub seq: u32,
    pub wait: bool,
    pub load: Option<PoolLoad>,
    /// endGame's next map (pendingNext: the list's when it was loaded then)
    pub pending: Option<String>,
}

fn id_ok(x: &str) -> bool {
    (1..=40).contains(&x.len()) && x.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
/// queueOf(def) in CUSTOM_QUEUES
fn custom_queue(def: &Value) -> bool {
    let q = if def["gravity"].as_bool() == Some(true) || def["gravity"].as_f64().map_or(false, |g| g != 0.0) { "gravity" } else { def["mode"].as_str().unwrap_or("") };
    CUSTOM_QUEUES.contains(&q)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// room.ts shuffled: a Fisher-Yates shuffle with the room's Math.random, `first` moved to the front
    fn shuffled(&mut self, ids: &[String], first: Option<&str>) -> Vec<String> {
        let mut out = ids.to_vec();
        let mut k = out.len();
        while k > 1 {
            k -= 1;
            let j = (self.random() * (k + 1) as f64).floor() as usize;
            out.swap(k, j);
        }
        if let Some(i) = first.and_then(|f| out.iter().position(|x| x == f)).filter(|i| *i > 0) {
            let x = out.remove(i);
            out.insert(0, x);
        }
        out
    }
    /// Room.setList: a saved list (or ticked maps: pool), only its order (no maps), or none
    pub(crate) fn set_list(&mut self, l: Option<&Value>, pool: bool) {
        let Some(l) = l.filter(|l| l.is_object()) else {
            self.custom.lists.list = None;
            self.custom.lists.next = None;
            self.custom.lists.wait = false;
            self.custom.lists.seq += 1;
            self.custom.lists.load = None;
            return;
        };
        let cur = self.map_id();
        let Some(maps) = l["maps"].as_array() else {
            // (only the order changed)
            let Some(shuffle) = l["shuffle"].as_bool() else { return };
            let Some(list) = self.custom.lists.list.clone() else { return };
            if shuffle == list.shuffle {
                return;
            }
            let order = if shuffle { self.shuffled(&list.maps, Some(&cur)) } else { list.maps.clone() };
            let pos = order.iter().position(|x| *x == cur).map_or(-1, |p| p as i64);
            if let Some(cl) = self.custom.lists.list.as_mut() {
                cl.shuffle = shuffle;
                cl.order = order;
                cl.pos = pos;
            }
            return self.plan_list_next();
        };
        let mut ids: Vec<String> = vec![];
        for x in maps.iter().filter_map(|x| x.as_str()).filter(|x| id_ok(x)) {
            if !ids.iter().any(|y| y == x) {
                ids.push(x.to_string());
            }
        }
        ids.truncate(200);
        if ids.is_empty() {
            return;
        }
        if !pool {
            self.custom.lists.seq += 1;
            self.custom.lists.load = None;
        }
        self.custom.lists.wait = false;
        let shuffle = l["shuffle"] == true;
        let order = if shuffle { self.shuffled(&ids, Some(&cur)) } else { ids.clone() };
        let pos = order.iter().position(|x| *x == cur).map_or(-1, |p| p as i64);
        let id: String = l["id"].as_str().map(String::from).unwrap_or_else(|| super::msgs::js_string(&l["id"])).chars().take(20).collect();
        let id = if l["id"].is_null() { String::new() } else { id };
        let name = l["name"].as_str().map(|n| n.split_whitespace().collect::<Vec<_>>().join(" ")).unwrap_or_default().chars().take(40).collect::<String>();
        let name = if name.is_empty() { "Map list".to_string() } else { name };
        self.custom.lists.list = Some(MapList { id, name, maps: ids, shuffle, order, pos, pool });
        self.plan_list_next();
        // (start on the list's first map unless this one is in it)
        if pos < 0 && self.phase == PHASE_WARMUP {
            if let Some(n) = self.custom.lists.next.clone().filter(|n| n.ready) {
                self.change_map(&n.id);
            }
        }
    }
    /// Room.setPool: the host's ticked maps, checked strictly, loaded first (World's maps by id), then the list
    pub(crate) fn set_pool(&mut self, who: Option<usize>, raw: &[Value], shuffle: bool) {
        self.custom.lists.seq += 1;
        let seq = self.custom.lists.seq;
        self.custom.lists.wait = false;
        self.custom.lists.load = None;
        let pid = who.map_or(0, |i| self.players[i].id);
        let fail = |r: &mut Room, msg: &str| r.say_to(pid, json!({ "t": "error", "msg": msg }));
        if raw.iter().any(|x| x.as_str().map_or(true, |s| !id_ok(s) || s.starts_with("test-"))) {
            return fail(self, "Some of those aren\u{2019}t maps.");
        }
        let mut ids: Vec<String> = vec![];
        for x in raw.iter().filter_map(|x| x.as_str()) {
            if !ids.iter().any(|y| y == x) {
                ids.push(x.to_string());
            }
        }
        if ids.is_empty() {
            return fail(self, "Pick at least one map.");
        }
        if ids.len() > POOL_MAX {
            return fail(self, &format!("Pick up to {POOL_MAX} maps."));
        }
        let (joined, user) = who.map_or((0, None), |i| (self.players[i].joined, self.players[i].ext.user_id));
        let got: Vec<Option<Result<String, String>>> = ids.iter().map(|id| self.next.catalog.contains_key(id).then(|| self.pool_check(id))).collect();
        self.custom.lists.load = Some(PoolLoad { seq, ids: ids.clone(), got, shuffle, pid, joined });
        if self.custom.lists.load.as_ref().unwrap().got.iter().all(|g| g.is_some()) {
            self.pool_apply(false);
            return;
        }
        self.custom.lists.wait = true;
        for (k, id) in ids.iter().enumerate() {
            if !self.next.catalog.contains_key(id) {
                self.custom_fetch(id, user, MapFor::Pool { seq, k });
            }
        }
    }
    /// one ticked map as the pool takes it: playable here, else why not (the Node room's refusal, or this room's)
    fn pool_check(&self, id: &str) -> Result<String, String> {
        pool_why(&self.next.catalog[id].map, id, &self.settings).map(|_| id.to_string())
    }
    /// a ticked map's answer from World
    pub(crate) fn pool_answer(&mut self, seq: u32, k: usize, def: Option<Value>) {
        if self.custom.lists.load.as_ref().map_or(true, |l| l.seq != seq) {
            return;
        }
        let id = self.custom.lists.load.as_ref().unwrap().ids[k].clone();
        let res = match def {
            None => Err(format!("{id} isn\u{2019}t a map.")),
            Some(d) => {
                if !custom_queue(&d) {
                    Err(format!("{} can\u{2019}t be played in a custom game.", d["name"].as_str().unwrap_or(&id)))
                } else {
                    match self.custom_admit(&d) {
                        Ok(_) => self.pool_check(&id),
                        Err(_) => Err(format!("{} needs a Backup game.", d["name"].as_str().unwrap_or(&id))),
                    }
                }
            }
        };
        if let Some(l) = self.custom.lists.load.as_mut() {
            l.got[k] = Some(res);
        }
        if self.custom.lists.load.as_ref().unwrap().got.iter().all(|g| g.is_some()) {
            self.pool_apply(true);
        }
    }
    /// setPool's apply: the first bad one refuses the set; else the list, the first pick first when in order
    fn pool_apply(&mut self, later: bool) {
        let Some(l) = self.custom.lists.load.take() else { return };
        self.custom.lists.wait = false;
        if let Some(Err(msg)) = l.got.iter().flatten().find(|g| g.is_err()).cloned() {
            if self.idx(l.pid).map_or(false, |i| self.players[i].joined == l.joined) {
                self.say_to(l.pid, json!({ "t": "error", "msg": msg }));
            }
            return;
        }
        self.set_list(Some(&json!({ "id": "", "name": "Picked maps", "shuffle": l.shuffle, "maps": l.ids })), true);
        if !l.shuffle && self.phase == PHASE_WARMUP && self.map_id() != l.ids[0] {
            self.change_map(&l.ids[0]);
        }
        if later {
            self.balance_bots();
            self.admin.room_dirty = true;
        }
    }
    /// Room.syncList: after a map change, where the new map sits in the list, then what comes next
    pub(crate) fn sync_list(&mut self) {
        let Some(mut l) = self.custom.lists.list.clone() else { return };
        let cur = self.map_id();
        match self.custom.lists.next.clone().filter(|n| n.id == cur) {
            Some(n) => {
                l.order = n.order;
                l.pos = n.pos as i64;
            }
            None => l.pos = l.order.iter().position(|x| *x == cur).map_or(-1, |p| p as i64),
        }
        self.custom.lists.list = Some(l);
        self.plan_list_next();
    }
    /// Room.planListNext: the next map in the list (a fresh shuffle each round, never starting with this map), loaded
    fn plan_list_next(&mut self) {
        let Some(l) = self.custom.lists.list.clone() else {
            self.custom.lists.next = None;
            return;
        };
        let cur = self.map_id();
        let (mut pos, mut order) = ((l.pos + 1) as usize, l.order.clone());
        if pos >= order.len() {
            pos = 0;
            if l.shuffle && order.len() > 1 {
                order = self.shuffled(&l.maps, None);
                if order[0] == cur {
                    let x = order.remove(0);
                    order.push(x);
                }
            }
        }
        let id = order[pos].clone();
        let ready = self.next.catalog.contains_key(&id);
        // (a map this room holds that it can't play with these rules: never switched to)
        let ready = ready && self.pool_check(&id).is_ok();
        self.custom.ask_n += 1;
        let ask = self.custom.ask_n;
        self.custom.lists.next = Some(ListNext { id: id.clone(), pos, order, ready, ask });
        if !ready && !self.next.catalog.contains_key(&id) {
            let user = self.players.iter().find(|p| p.id == self.next.host_id && p.bot.is_none()).and_then(|p| p.ext.user_id);
            self.custom_fetch(&id, user, MapFor::ListNext { ask });
        }
    }
    /// the list being played, for a room moving to another server (room-handoff, carry.rs custom_carry), or null
    pub(crate) fn list_carry(&self) -> Value {
        self.custom.lists.list.as_ref().map_or(Value::Null, |l| json!({ "id": l.id, "name": l.name, "maps": l.maps, "shuffle": l.shuffle, "order": l.order, "pos": l.pos, "pool": l.pool }))
    }
    /// the list a moved room was playing (list_carry), as it was, its next map planned (loaded from World when this room
    /// doesn't hold it); anything that doesn't read leaves the room without a list
    pub(crate) fn list_restore(&mut self, v: &Value) {
        let ids = |x: &Value| -> Vec<String> { x.as_array().map_or(vec![], |a| a.iter().filter_map(|m| m.as_str()).filter(|m| id_ok(m)).take(200).map(String::from).collect()) };
        let (maps, order) = (ids(&v["maps"]), ids(&v["order"]));
        if !v.is_object() || maps.is_empty() || order.is_empty() {
            return;
        }
        let pos = v["pos"].as_i64().filter(|p| *p >= -1 && *p < order.len() as i64).unwrap_or(-1);
        let s = |k: &str, n: usize| v[k].as_str().unwrap_or("").chars().take(n).collect::<String>();
        self.custom.lists.list = Some(MapList { id: s("id", 20), name: s("name", 40), maps, shuffle: v["shuffle"] == true, order, pos, pool: v["pool"] == true });
        self.plan_list_next();
    }
    /// the list's next map from World
    pub(crate) fn list_next_answer(&mut self, ask: u32, def: Option<Value>) {
        if self.custom.lists.next.as_ref().map_or(true, |n| n.ask != ask) {
            return;
        }
        let Some(d) = def else { return };
        let ok = self.custom_admit(&d).is_ok();
        let id = self.custom.lists.next.as_ref().unwrap().id.clone();
        if !ok || self.pool_check(&id).is_err() {
            // (the host hears it: the list stays on this map)
            if let Some(h) = self.players.iter().find(|p| p.id == self.next.host_id && p.bot.is_none()).map(|p| p.id) {
                self.tell(h, super::custom::MAP_NEEDS_BACKUP);
            }
            return;
        }
        if let Some(n) = self.custom.lists.next.as_mut() {
            n.ready = true;
        }
        // (the list's first map, picked while nothing else was in it yet)
        if self.custom.lists.list.as_ref().map_or(false, |l| l.pos < 0) && self.phase == PHASE_WARMUP {
            self.change_map(&id);
        }
        self.admin.room_dirty = true;
    }
    /// listDef: the list's next map, if loaded and it's this id
    pub(crate) fn list_def(&self, id: &str) -> Option<String> {
        self.custom.lists.next.as_ref().filter(|n| n.ready && n.id == id).map(|n| n.id.clone())
    }
    /// privateNextId at endGame (pendingNext)
    pub(crate) fn lists_end(&mut self) {
        self.custom.lists.pending = self.custom.lists.next.as_ref().filter(|n| n.ready).map(|n| n.id.clone());
    }
    /// the next game's map from the list (listDef(pendingNext)), taken once
    pub(crate) fn list_take(&mut self) -> Option<String> {
        let p = self.custom.lists.pending.take()?;
        self.list_def(&p)
    }
    /// listView and the ticked maps, for room.ts info()'s settings
    pub(crate) fn list_view(&self, s: &mut Value) {
        let Some(l) = &self.custom.lists.list else { return };
        let mut v = json!({ "id": l.id, "name": l.name, "shuffle": l.shuffle, "n": l.maps.len(), "at": l.pos + 1 });
        if let Some(n) = self.custom.lists.next.as_ref().filter(|n| n.ready) {
            v["next"] = self.next.catalog[&n.id].map["name"].clone();
        }
        if l.pool {
            v["pool"] = json!(true);
            s["pool"] = json!(l.maps);
        }
        s["list"] = v;
    }
    /// the next map's name for the end screen, when the list's next is loaded
    pub(crate) fn list_next_name(&self) -> Option<Value> {
        let n = self.custom.lists.next.as_ref().filter(|n| n.ready)?;
        Some(self.next.catalog[&n.id].map["name"].clone())
    }
    /// the saved game's list (a saved list's id, l-...)
    pub(crate) fn list_record(&self) -> Option<String> {
        let l = self.custom.lists.list.as_ref().filter(|l| !l.pool)?;
        let ok = l.id.len() >= 6 && l.id.len() <= 18 && l.id.starts_with("l-") && l.id[2..].bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
        ok.then(|| l.id.clone())
    }
}

/// a ticked map's pool verdict (Room::pool_check): playable here, else the line the host reads
fn pool_why(def: &Value, id: &str, settings: &Value) -> Result<(), String> {
    let name = def["name"].as_str().unwrap_or(id).to_string();
    if !custom_queue(def) {
        return Err(format!("{name} can\u{2019}t be played in a custom game."));
    }
    // (a map the new engine cannot play yet, port M4: the same line as everywhere, never a fallback game)
    if super::custom::map_problem(def) == Some("map engine") {
        return Err(super::custom::FLOOR_GAP_COPY.to_string());
    }
    if super::custom::map_problem(def).is_some() || settings["rules"].as_object().map_or(false, |r| super::rules::rules_problem(r, def).is_some()) {
        return Err(format!("{name} needs a Backup game."));
    }
    Ok(())
}

#[cfg(test)]
mod pool_line_tests {
    use serde_json::json;
    #[test]
    fn a_floor_gap_map_in_a_pool_reads_the_floor_line() {
        // (custom.rs floor_gap_refuses_builder_and_capsules_on_moving_bodies_only's map, with a gear-bodied dropper: refused on the
        // floor, played by the compare build)
        let mut rows = vec!["#".repeat(24)];
        for y in 1..11 {
            rows.push(if y == 10 { format!("#.rR{}Bb.#", ".".repeat(16)) } else { format!("#{}#", ".".repeat(22)) });
        }
        rows.push("#".repeat(24));
        let d = json!({ "id": "u-drop", "name": "Drop", "mode": "ctf", "tiles": rows,
            "contraptions": [{ "kind": "dropper", "x": 12, "y": 5, "angle": 0, "body": { "k": "gear", "r": 1, "n": 8 } }] });
        let got = super::pool_why(&d, "u-drop", &json!({}));
        if cfg!(floor_only) {
            assert_eq!(got, Err("This map needs a piece that is not ready on the new engine yet.".to_string()));
        } else {
            assert_eq!(got, Ok(()));
        }
    }
}
