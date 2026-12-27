use super::*;
use serde_json::{json, Value};

pub const HANGOUT_TEAM_SIZE: u64 = 16;
pub const HANGOUT_TEAM_MAX: u64 = 24;
/// the seats a side World's setup asks for (`hangSide`: a whole number 1 to HANGOUT_TEAM_MAX, past it HANGOUT_TEAM_MAX),
/// else HANGOUT_TEAM_SIZE
pub fn hang_side(cfg: &Value) -> u64 {
    match cfg["hangSide"].as_f64() {
        Some(v) if v.is_finite() && v >= 1.0 => (v.floor() as u64).min(HANGOUT_TEAM_MAX),
        _ => HANGOUT_TEAM_SIZE,
    }
}
/// shared/hangMaps.ts HANG_PICKS: the maps on offer, in the order shown
pub const HANG_PICKS: [&str; 6] = ["hangout-park", "hang-cave", "hangout", "hang-park", "hangout-rink", "hang-arena"];
/// shared/hangMaps.ts: a vote is open this long; between one person's suggestions; a changed map stays this long; the
/// line before it goes back; nobody here this long: back to its own map (ticks, 60 a second)
pub const HANG_VOTE_TICKS: u32 = 30 * 60;
pub const HANG_GAP_TICKS: u32 = 60 * 60;
pub const HANG_STAY_TICKS: u32 = 20 * 60 * 60;
pub const HANG_WARN_TICKS: u32 = 2 * 60 * 60;
pub const HANG_EMPTY_TICKS: u32 = 30 * 60;
/// hangNeed: yes votes a suggestion needs, more than half of the people here
pub fn hang_need(people: usize) -> usize {
    people.max(1) / 2 + 1
}
/// hangMaps.ts mins: ticks as whole minutes
fn mins(ticks: u32) -> u32 {
    crate::room::js_round(ticks as f64 / 3600.0) as u32
}

/// a vote going on (hangMaps.ts Vote): yes and no in the order they came (a JavaScript Set's)
#[derive(Debug, Clone)]
pub struct HangVote {
    pub map: String,
    pub name: String,
    pub by: String,
    pub yes: Vec<u8>,
    pub no: Vec<u8>,
    pub until: u32,
    pub keep: bool,
}

/// hangMaps.ts HangMaps: the vote and the way back to the room's own map
#[derive(Debug, Clone)]
pub struct HangMaps {
    pub vote: Option<HangVote>,
    /// the tick the room left its own map (0: on it)
    pub changed_at: u32,
    pub warned: bool,
    /// the tick the room emptied (-1: someone's here)
    pub empty_since: i64,
    /// each person's last suggestion (account or guest key), in the order first made
    pub asked: Vec<(String, u32)>,
    /// the room's own map: its id and name
    pub home: String,
    pub home_name: String,
}

impl HangMaps {
    pub fn new(home: &Value) -> HangMaps {
        HangMaps { vote: None, changed_at: 0, warned: false, empty_since: -1, asked: vec![], home: home["id"].as_str().unwrap_or("").to_string(), home_name: home["name"].as_str().unwrap_or("").to_string() }
    }
    /// the maps on offer: the room's own first when it isn't one of HANG_PICKS
    pub fn ids(&self) -> Vec<String> {
        let mut v: Vec<String> = if HANG_PICKS.contains(&self.home.as_str()) { vec![] } else { vec![self.home.clone()] };
        v.extend(HANG_PICKS.iter().map(|s| s.to_string()));
        v
    }
    /// RoomInfo.hangMaps
    pub fn info(&self) -> Value {
        json!({ "ids": self.ids(), "home": self.home })
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// humans(): the people here (bots and spare balls don't vote)
    fn hang_people(&self) -> Vec<(u8, String, Option<String>)> {
        self.players.iter().filter(|p| p.bot.is_none() && !p.spare).map(|p| (p.id, p.name.clone(), p.ext.key.clone())).collect()
    }
    /// hangMapsFor's resolve: a map the room holds (its own, the catalog's: the six asked of World as the room opened)
    fn hang_resolve(&self, id: &str) -> Option<String> {
        if let Some(e) = self.next.catalog.get(id) {
            return Some(e.map["name"].as_str().unwrap_or("").to_string());
        }
        None
    }
    /// the settings a Hangout room keeps (a map's own game never turns its bots on or shrinks it)
    fn hang_settings(&mut self) {
        let side = self.hang_side;
        let s = &mut self.settings;
        s["bots"] = json!(false);
        s["listed"] = json!(true);
        s["title"] = json!("Hangout");
        s["teamSize"] = json!(side);
        self.custom_sync();
    }
    /// room.ts freePlay: a private game that's on (captures count and show) with no clock, cap or mercy; everyone back
    /// at the start. Home's Hangout rooms and places play Hangout maps only: that mode's countdown and start.
    pub(crate) fn free_play(&mut self) {
        if !self.is_private {
            return;
        }
        self.free_playing = true;
        self.settings["capLimit"] = json!(0);
        self.settings["mercy"] = json!(0);
        self.cap_limit = 0;
        self.mercy = 0;
        self.reset_game();
        self.phase = PHASE_PLAYING;
        self.phase_ends = 0;
        self.next.game_start = self.tick;
        // (the modes set up as for a real game (a zombie, the race's gun, the first round), still with no clock: a
        // sandbox plays any of them, sandbox.rs)
        self.infect_countdown();
        self.mini_countdown();
        self.hang_countdown();
        self.infect_start();
        self.trails_start();
        self.knock_start();
        self.mini_start();
        self.race_start();
        self.goal_start();
        self.hang_start();
        self.phase_ends = 0;
    }
    /// room.ts makeHangout: Home's Hangout room, on from the start, nobody hosting, its map vote
    pub fn make_hangout(&mut self) {
        self.hangout_room();
        if !self.is_private {
            return;
        }
        // (a world map's room, one with doors: no map vote, like a place, so nobody votes the Plaza away from its doors;
        // door.rs, rustCustom.ts rustHangNeeds)
        if door::has_doors(&self.map_def) {
            self.hang_maps = None;
            return;
        }
        let hm = HangMaps::new(&self.map_def);
        // (the maps on offer the room doesn't hold yet: asked of World now, map/<id>, into the catalog if it plays them:
        // custom.rs MapFor::Hold; a recording's game file holds them)
        for id in hm.ids() {
            if !self.next.catalog.contains_key(&id) {
                self.custom_fetch(&id, None, custom::MapFor::Hold);
            }
        }
        self.hang_maps = Some(hm);
    }
    fn hangout_room(&mut self) {
        if !self.is_private {
            return;
        }
        self.hangout = true;
        // (hostId -1: nobody hosts, and nobody takes it on joining, scrims.rs's `nobody`)
        self.next.host_id = 0;
        self.custom.m.nobody = true;
        self.hang_settings();
        self.free_play();
    }
    pub fn make_place(&mut self, cfg: &Value) {
        if !self.is_private {
            return;
        }
        self.hangout_room();
        self.hang_maps = None;
        self.place_owner = cfg["owner"].as_f64().map(|v| v as i64);
        // (String(p.pw ?? '').slice(0, 40))
        let pw = match &cfg["pw"] { Value::String(s) => s.clone(), Value::Null => String::new(), v => v.to_string() };
        self.custom.password = crate::room::custom::cut16(&pw, 40);
        let cap = cfg["cap"].as_f64().unwrap_or(f64::NAN);
        let side = (cap / 2.0).ceil().max(1.0);
        self.settings["listed"] = json!(false);
        self.settings["title"] = self.map_def["name"].clone();
        self.settings["teamSize"] = if side.is_finite() { json!(side as u64) } else { Value::Null };
        self.custom_sync();
    }
    pub fn make_hang_from(&mut self, cfg: &Value) {
        let place = cfg["place"].is_object();
        self.hang_side = hang_side(cfg);
        if crate::objects::truthy(&cfg["hangout"]) {
            if place {
                self.hangout_room();
            } else {
                self.make_hangout();
            }
        }
        if place {
            self.make_place(&cfg["place"]);
        }
    }
    pub fn hang_map_problem(cfg: &Value) -> Option<&'static str> {
        let mut map = cfg["map"].clone();
        if cfg["place"].is_object() {
            if let Some(o) = map.as_object_mut() {
                o.shift_remove("place");
            }
        }
        crate::room::custom::map_problem_with(&map, false)
    }

    /// hang_view written straight as text under "hangMap" (statemsg.rs state_write)
    pub(crate) fn hang_view_w(&self, s: &mut super::statemsg::Obj) {
        let Some(hm) = self.hang_maps.as_ref() else { return };
        if hm.vote.is_none() && hm.changed_at == 0 {
            return;
        }
        s.obj("hangMap", |out| {
            if let Some(v) = &hm.vote {
                out.obj("vote", |vv| {
                    vv.set("map", &v.map);
                    vv.set("name", &v.name);
                    vv.set("by", &v.by);
                    vv.set("yes", &v.yes);
                    vv.set("no", &v.no);
                    vv.set("need", &hang_need(self.hang_people().len()));
                    vv.set("until", &v.until);
                    if v.keep {
                        vv.set("keep", &true);
                    }
                });
            }
            if hm.changed_at != 0 {
                out.set("back", &(hm.changed_at + HANG_STAY_TICKS));
            }
        });
    }
    /// GameState.hangMap: the vote going on, and the tick the room goes back to its own map
    #[cfg(any(test, feature = "send-check"))]
    pub(crate) fn hang_view(&self) -> Option<Value> {
        let hm = self.hang_maps.as_ref()?;
        if hm.vote.is_none() && hm.changed_at == 0 {
            return None;
        }
        let mut out = json!({});
        if let Some(v) = &hm.vote {
            let mut vv = json!({ "map": v.map, "name": v.name, "by": v.by, "yes": v.yes, "no": v.no, "need": hang_need(self.hang_people().len()), "until": v.until });
            if v.keep {
                vv["keep"] = json!(true);
            }
            out["vote"] = vv;
        }
        if hm.changed_at != 0 {
            out["back"] = json!(hm.changed_at + HANG_STAY_TICKS);
        }
        Some(out)
    }

    /// HangMaps.act: a suggestion (no vote going on), or a yes or no on the one going on
    pub(crate) fn hang_act(&mut self, i: usize, map_id: &str, yes: bool) {
        let (pid, pname) = (self.players[i].id, self.players[i].name.clone());
        let key = self.players[i].ext.key.clone().unwrap_or_else(|| format!("id:{pid}"));
        let Some(hm) = self.hang_maps.as_mut() else { return };
        if let Some(v) = hm.vote.as_mut() {
            if v.map != map_id {
                let line = format!("One vote at a time. {} is being voted on.", v.name);
                return self.tell(pid, &line);
            }
            let (add, drop) = if yes { (&mut v.yes, &mut v.no) } else { (&mut v.no, &mut v.yes) };
            if add.contains(&pid) {
                return;
            }
            add.push(pid);
            drop.retain(|x| *x != pid);
            return self.hang_check();
        }
        if !yes {
            return;
        }
        if !hm.ids().iter().any(|x| x == map_id) {
            return self.tell(pid, "That map isn\u{2019}t on the Hangout list.");
        }
        let changed_at = hm.changed_at;
        let Some(name) = self.hang_resolve(map_id) else { return self.tell(pid, "Couldn\u{2019}t load that map.") };
        let keep = Some(map_id) == self.map_def["id"].as_str();
        if keep && changed_at == 0 {
            return self.tell(pid, &format!("Already on {name}."));
        }
        let tick = self.tick;
        let hm = self.hang_maps.as_mut().unwrap();
        if let Some(&(_, last)) = hm.asked.iter().find(|a| a.0 == key) {
            if tick - last < HANG_GAP_TICKS {
                let secs = ((HANG_GAP_TICKS - (tick - last)) as f64 / 60.0).ceil();
                return self.tell(pid, &format!("You can suggest a map again in {secs} s."));
            }
        }
        match hm.asked.iter_mut().find(|a| a.0 == key) {
            Some(a) => a.1 = tick,
            None => hm.asked.push((key, tick)),
        }
        hm.vote = Some(HangVote { map: map_id.to_string(), name: name.clone(), by: pname.clone(), yes: vec![pid], no: vec![], until: tick + HANG_VOTE_TICKS, keep });
        let n = self.hang_people().len();
        if n > 1 {
            let line = format!("{pname} {} {name} (1/{}). Type /yes or /no.", if keep { "wants to keep" } else { "suggests" }, hang_need(n));
            self.system(&line, None);
        }
        self.hang_check();
    }

    /// HangMaps.check: is the vote decided (passed, out of time, or too many no to pass)
    pub(crate) fn hang_check(&mut self) {
        let here: Vec<u8> = self.hang_people().iter().map(|p| p.0).collect();
        let tick = self.tick;
        let Some(v) = self.hang_maps.as_mut().and_then(|h| h.vote.as_mut()) else { return };
        v.yes.retain(|x| here.contains(x));
        v.no.retain(|x| here.contains(x));
        let need = hang_need(here.len());
        if v.yes.len() >= need {
            let v = v.clone();
            return self.hang_pass(v, here.len());
        }
        if tick >= v.until || here.len().saturating_sub(v.no.len()) < need {
            let v = v.clone();
            self.hang_maps.as_mut().unwrap().vote = None;
            let line = if v.keep { format!("{} didn\u{2019}t get enough votes to stay.", v.name) } else { format!("{} didn\u{2019}t get enough votes.", v.name) };
            self.system(&line, None);
        }
    }

    /// HangMaps.pass
    fn hang_pass(&mut self, v: HangVote, people: usize) {
        let tick = self.tick;
        let hm = self.hang_maps.as_mut().unwrap();
        hm.vote = None;
        if v.keep {
            hm.changed_at = tick;
            hm.warned = false;
            return self.system(&format!("{} stays {} more minutes.", v.name, mins(HANG_STAY_TICKS)), None);
        }
        let Some(name) = self.hang_resolve(&v.map) else { return };
        let say = if people > 1 { format!("Vote passed. Map changed to {name}.") } else { format!("{} changed the map to {name}.", v.by) };
        self.hang_go(&v.map, Some(say));
    }

    /// HangMaps.go, then the room's change: everyone on the new map in free play, chat, voice and who's here kept, the
    /// room's info out again (room.ts hangMapsFor's change)
    fn hang_go(&mut self, id: &str, say: Option<String>) {
        let tick = self.tick;
        let hm = self.hang_maps.as_mut().unwrap();
        hm.vote = None;
        hm.changed_at = if id == hm.home { 0 } else { tick };
        hm.warned = false;
        if self.next.catalog.contains_key(id) {
            self.change_map(id);
            self.hang_settings();
            self.balance_bots();
            self.free_play();
            self.admin.room_dirty = true;
        }
        if let Some(s) = say {
            self.system(&s, None);
        }
    }

    /// HangMaps.second, once a second: the vote's clock, the way back, an empty room
    pub(crate) fn hang_second(&mut self) {
        if self.hang_maps.is_none() {
            return;
        }
        self.hang_check();
        let people = self.hang_people().len();
        let tick = self.tick;
        let map_id = self.map_def["id"].as_str().unwrap_or("").to_string();
        let map_name = self.map_def["name"].as_str().unwrap_or("").to_string();
        let hm = self.hang_maps.as_mut().unwrap();
        if people == 0 {
            if hm.empty_since < 0 {
                hm.empty_since = tick as i64;
            } else if map_id != hm.home && tick as i64 - hm.empty_since >= HANG_EMPTY_TICKS as i64 {
                let home = hm.home.clone();
                self.hang_go(&home, None);
            }
            return;
        }
        hm.empty_since = -1;
        if hm.changed_at == 0 || hm.vote.is_some() {
            return;
        }
        let back = hm.changed_at + HANG_STAY_TICKS;
        if tick >= back {
            let (home, name) = (hm.home.clone(), hm.home_name.clone());
            return self.hang_go(&home, Some(format!("Back to {name}.")));
        }
        if !hm.warned && tick >= back - HANG_WARN_TICKS {
            hm.warned = true;
            let line = format!("Back to {} in {} minutes. Suggest {map_name} again to keep it.", hm.home_name, mins(HANG_WARN_TICKS));
            self.system(&line, None);
        }
    }

    /// the chat box's /yes and /no on the map being voted on (room.ts); false: not this room's command
    pub(crate) fn hang_chat(&mut self, i: usize, cmd: &str) -> bool {
        if self.hang_maps.is_none() || (cmd != "yes" && cmd != "no") {
            return false;
        }
        let id = self.players[i].id;
        match self.hang_maps.as_ref().and_then(|h| h.vote.as_ref()).map(|v| v.map.clone()) {
            None => self.tell(id, "No map vote going on. Change map is in the Esc menu."),
            Some(m) => self.on_message(id, &json!({ "t": "vote", "mapId": m, "on": cmd == "yes" })),
        }
        true
    }

    pub fn hang_summary(&self, s: &mut Value) {
        if self.hangout {
            s["hang"] = json!(true);
        }
        if let Some(o) = self.place_owner {
            s["place"] = json!(o);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn need_and_minutes() {
        // (shared/hangMaps.ts hangNeed: more than half; alone, 1)
        assert_eq!([0, 1, 2, 3, 4, 5, 16].map(hang_need), [1, 1, 2, 2, 3, 3, 9]);
        assert_eq!(mins(HANG_STAY_TICKS), 20);
        assert_eq!(mins(HANG_WARN_TICKS), 2);
        // (the room's own map first when it isn't on the list)
        let h = HangMaps::new(&json!({ "id": "place-x", "name": "X" }));
        assert_eq!(h.info(), json!({ "ids": ["place-x", "hangout-park", "hang-cave", "hangout", "hang-park", "hangout-rink", "hang-arena"], "home": "place-x" }));
        assert_eq!(HangMaps::new(&json!({ "id": "hangout-park" })).ids().len(), 6);
    }

    fn rink() -> Room {
        let mut map: Value = serde_json::from_str(include_str!("../maps/bi-hangout-rink.json")).unwrap();
        map["mode"] = json!("hang");
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "A", "team": 1 }]);
        base["fillTo"] = json!(1);
        let mut r = Room::from_map(&map, &base, &[1]).expect("map engine");
        r.is_private = true;
        r
    }

    #[test]
    fn hangout_seats() {
        let seats = |cfg: Value| {
            let mut h = rink();
            h.make_hang_from(&cfg);
            (h.team_size(), h.settings["teamSize"].as_u64())
        };
        assert_eq!(seats(json!({ "hangout": true })), (16, Some(16)), "a Hangout room, no ask: 16 a side");
        for (ask, side) in [(json!(12), 12), (json!(16), 16), (json!(24), 24), (json!(24.9), 24), (json!(48), 24), (json!(1), 1)] {
            assert_eq!(seats(json!({ "hangout": true, "hangSide": ask.clone() })), (side, Some(side as u64)), "an ask of {ask}");
        }
        for ask in [json!(0), json!(-3), json!("24"), json!(null), json!(f64::MAX)] {
            let want = if ask.as_f64() == Some(f64::MAX) { 24 } else { 16 };
            assert_eq!(seats(json!({ "hangout": true, "hangSide": ask.clone() })).0, want, "an ask of {ask}");
        }
        for (cap, side) in [(6, 3), (8, 4), (12, 6), (16, 8)] {
            let mut p = rink();
            p.make_hang_from(&json!({ "hangout": true, "hangSide": 24, "place": { "owner": 7, "pw": "x", "cap": cap } }));
            assert_eq!((p.team_size(), p.settings["teamSize"].as_u64()), (side, Some(side as u64)), "a place of {cap}");
        }
        // (a room made a Hangout without a setup (door.rs, a recording): the default)
        let mut d = rink();
        d.make_hangout();
        assert_eq!(d.team_size(), HANGOUT_TEAM_SIZE as usize, "make_hangout alone");
    }
}
