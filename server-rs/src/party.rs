//! Party mode (server/party.ts, room.ts's Party sites): a custom game whose host turns Party on plays a mini-game every
//! round, each its own short game on its own map, points across the rounds (the best placed 3, the next 2, the next 1;
//! a team game: the winning team 3, the other 1), the standings on the end screen in each round's result, an 11 s break,
//! and straight into the next round. The host's pick of two or more games (RoomSettings.party.games), or every game
//! (rust-gaps-4: each game of the pool plays here, mini.rs, its bots from the brain); a game this room didn't play, or
//! whose bots it couldn't run with bots on, would need a Backup game ("That setting needs a Backup game."). Community
//! maps (partyMaps.ts, rust-gaps-11): the pool asked of World (`party-maps`, net.rs) when a party starts and at most
//! every three minutes, its maps drawn as room.ts draws them, the next round's fetched in the break; one that hasn't
//! loaded, or that this room doesn't play (custom.rs custom_admit), leaves the round its game's built-in arena, as a
//! Node room does when one hasn't loaded. Turning Party on in a lobby on another kind of map moves it to a random
//! game's arena: at once when the room holds it, else when World sends it (a new custom room holds none).
use super::*;
use serde_json::{json, Value};

/// party.ts PARTY_POINTS, PARTY_BREAK (ticks)
const PARTY_POINTS: [i64; 3] = [3, 2, 1];
pub const PARTY_BREAK: u32 = 11 * 60;
/// shared/minis partyPool(): each game's id, whether it has teams, its own map (MINI_BY_ID[id].map), and its maps, in
/// its order (custom-party-more: King of the hill, Survival waves, Juggernaut, Joust and Gun game, which mini.rs plays
/// with their bots since tsoff, joined the pool; a server without them dropped them from a host's pick)
const POOL: [(&str, bool, &str, &[&str]); 27] = [
    ("keepaway", false, "mini-courtyard", &["mini-courtyard"]),
    ("koth", false, "mini-summit", &["mini-summit"]),
    ("spleef", false, "mini-crumble", &["mini-crumble"]),
    ("potato", false, "mini-spudyard", &["mini-spudyard"]),
    ("chairs", false, "mini-parlor", &["mini-parlor"]),
    ("redlight", false, "mini-longlawn", &["mini-longlawn"]),
    ("survival", false, "mini-strikezone", &["mini-strikezone"]),
    ("freeze", true, "mini-snowfield", &["mini-snowfield"]),
    ("jugg", false, "mini-colosseum", &["mini-colosseum"]),
    ("joust", false, "mini-lists", &["mini-lists"]),
    ("gungame", false, "mini-armory", &["mini-armory"]),
    ("paint", true, "mini-gallery", &["mini-gallery"]),
    ("gold", true, "mini-prospect", &["mini-prospect"]),
    ("memory", false, "mini-recall", &["mini-recall"]),
    ("hockey", true, "mini-rink", &["mini-rink"]),
    ("bowling", false, "mini-alley", &["mini-alley"]),
    ("dodge", true, "mini-gym", &["mini-gym"]),
    ("hoops", true, "mini-hoops", &["mini-hoops"]),
    ("volley", true, "mini-volley", &["mini-volley"]),
    ("sandvolley", true, "mini-dunes", &["mini-dunes", "mini-boardwalk"]),
    ("watervolley", true, "mini-lagoon", &["mini-lagoon", "mini-poolside"]),
    ("arrows", false, "mini-longbow", &["mini-longbow"]),
    ("deatharrows", false, "mini-quiver", &["mini-quiver"]),
    ("ledgearrows", false, "mini-ledges", &["mini-ledges"]),
    ("wisp", true, "mini-glade", &["mini-glade"]),
    ("knockout", false, "mini-halo", &["mini-halo"]),
    ("heavyweights", false, "mini-hw-tiers", &["mini-hw-tiers", "mini-hw-plank", "mini-hw-dish", "mini-hw-islands", "mini-hw-rafters"]),
];

#[derive(Clone, Default)]
struct Row {
    id: u8,
    name: String,
    team: u8,
    pts: i64,
    last: i64,
    bot: bool,
}

/// party.ts Party
#[derive(Default)]
pub struct Party {
    pub round: u32,
    pub rounds: u32,
    table: Vec<(String, Row)>,
    played: Vec<(String, Vec<String>)>,
    recent: Vec<String>,
    pub game: String,
    next: String,
    next_map: String,
    only: Option<Vec<String>>,
    /// the community maps in the pool (partyMaps.ts), as the room last heard from World: map id and its game (60 at
    /// most, room.ts partyRefresh)
    community: Vec<(String, String)>,
    /// when the pool was last asked for (room.ts partyAsked: ms on party_clock), and an ask for net.rs to send
    /// (`party-maps`)
    asked: Option<f64>,
    pub ask: bool,
}

impl Party {
    pub fn live(&self) -> bool {
        self.round > 0
    }
    pub fn over(&self) -> bool {
        self.round >= self.rounds
    }
    fn begin(&mut self, rounds: u32) {
        *self = Party { rounds, only: self.only.take(), community: std::mem::take(&mut self.community), asked: self.asked, ask: self.ask, ..Default::default() };
    }
    fn stop(&mut self) {
        self.round = 0;
        self.game.clear();
        self.next.clear();
        self.next_map.clear();
    }
    /// entries: each game's maps, of the host's pick when it names any, then the community maps for those games
    fn entries(&self) -> Vec<(String, String)> {
        let pick: Vec<_> = self.only.as_ref().map_or(vec![], |o| POOL.iter().filter(|m| o.iter().any(|g| g == m.0)).collect());
        let pool: Vec<_> = if pick.is_empty() { POOL.iter().collect() } else { pick };
        let mut out: Vec<(String, String)> = pool.iter().flat_map(|m| m.3.iter().map(move |map| (m.0.to_string(), map.to_string()))).collect();
        out.extend(self.community.iter().filter(|c| pool.iter().any(|m| m.0 == c.1)).map(|c| (c.1.clone(), c.0.clone())));
        out
    }
    /// World's pool (`{maps: [{id, game}]}`): the first 60 kept, as room.ts does; anything else, none
    pub fn pool_answer(&mut self, v: Option<&Value>) {
        self.community = v.and_then(|v| v["maps"].as_array()).map_or(vec![], |a| a.iter().take(60).filter_map(|m| Some((m["id"].as_str()?.to_string(), m["game"].as_str()?.to_string()))).collect());
    }
}

/// a party game tb-rooms plays: a mini-game of mini.rs, and with bots on one whose bots the brain plays (a flat one's
/// with its mode block, modebrain.rs; a gravity one's with the gravity block, gravbrain.rs GRAV_MINIS)
fn party_game_ok(game: &str, bots: bool) -> bool {
    let Some(p) = POOL.iter().find(|m| m.0 == game) else { return false };
    let def = json!({ "mode": "mini", "mini": game, "id": p.2 });
    super::mini::plays(game) && (!bots || crate::room::modebrain::brain_mode_map(&def) || crate::room::gravbrain::GRAV_MINIS.contains(&game))
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// choose: a random entry whose game wasn't played lately (nor is the one on now)
    fn party_choose(&mut self, current: &str) -> Option<(String, String)> {
        let all = self.party.entries();
        if all.is_empty() {
            return None;
        }
        let fresh: Vec<_> = all.iter().filter(|e| !self.party.recent.iter().any(|r| *r == e.0) && e.0 != current).cloned().collect();
        let other: Vec<_> = all.iter().filter(|e| e.0 != current).cloned().collect();
        let pool = if !fresh.is_empty() { fresh } else if !other.is_empty() { other } else { all };
        let mut games: Vec<&str> = vec![];
        for e in &pool {
            if !games.contains(&e.0.as_str()) {
                games.push(&e.0);
            }
        }
        let g = games[(self.random() * games.len() as f64).floor() as usize].to_string();
        let maps: Vec<_> = pool.iter().filter(|e| e.0 == g).cloned().collect();
        Some(maps[(self.random() * maps.len() as f64).floor() as usize].clone())
    }
    /// room.ts partyRefresh: ask World for the pool now and then (a party's start, then at most every three minutes)
    fn party_refresh(&mut self, force: bool) {
        let now = self.party_clock();
        if !force && self.party.asked.map_or(false, |t| now - t < 180_000.0) {
            return;
        }
        self.party.asked = Some(now);
        self.party.ask = true;
    }
    /// the clock partyRefresh reads, in ms: tb-rooms' own monotonic one (as before, from the first read); the
    /// WebAssembly module's is the page's (Room.now_ms), as std::time has no clock on wasm32 and panics there
    /// (a hosted or local game turning Party on)
    fn party_clock(&self) -> f64 {
        #[cfg(target_arch = "wasm32")]
        return self.now_ms;
        #[cfg(not(target_arch = "wasm32"))]
        {
            static T0: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
            T0.get_or_init(std::time::Instant::now).elapsed().as_secs_f64() * 1000.0
        }
    }
    /// room.ts partyPrefetch: the next round's community map, fetched during the break (its game's built-in arena plays
    /// if it isn't here in time, or isn't one this room plays)
    fn party_prefetch(&mut self) {
        let id = self.party.next_map.clone();
        if id.is_empty() || self.next.catalog.contains_key(&id) {
            return;
        }
        self.custom_fetch(&id, None, super::custom::MapFor::Hold);
    }
    /// hostSettings' Party: on with its rounds and the host's games (in the lobby), off with null; refused (true) when
    /// it would play a game tb-rooms doesn't
    pub(crate) fn party_settings(&mut self, s: &Value) -> bool {
        if s.get("party").is_none() || self.phase != PHASE_WARMUP {
            return false;
        }
        if s["party"].is_null() {
            if let Some(o) = self.settings.as_object_mut() {
                o.shift_remove("party");
            }
            self.party.stop();
            return false;
        }
        if !s["party"].is_object() {
            return false;
        }
        let n = msgs::js_number_of(&s["party"]["rounds"]);
        let rounds = if n.is_finite() && n != 0.0 { js_round(n).clamp(3.0, 15.0) } else { 8.0 } as u32;
        let mut games: Vec<String> = vec![];
        for g in s["party"]["games"].as_array().into_iter().flatten().filter_map(|g| g.as_str()) {
            if POOL.iter().any(|m| m.0 == g) && !games.iter().any(|x| x == g) {
                games.push(g.to_string());
            }
        }
        // (fewer than two: a party of every game, rust-gaps-4; each one plays here, with its bots from the brain)
        let bots = self.private_bots;
        let every: Vec<String> = POOL.iter().map(|m| m.0.to_string()).collect();
        let pick = if games.len() >= 2 { games.clone() } else { every };
        if !pick.iter().all(|g| party_game_ok(g, bots)) {
            return true;
        }
        if games.len() >= 2 {
            self.settings["party"] = json!({ "rounds": rounds, "games": games });
            self.party.only = Some(games.clone());
        } else {
            self.settings["party"] = json!({ "rounds": rounds });
            self.party.only = None;
        }
        // (the community maps in the pool, so they're known by the first break: room.ts partyRefresh)
        self.party_refresh(false);
        // (the lobby onto a mini-game map, a random one of every game's, the host's pick or not, as room.ts does: one it
        // holds at once, else once World sends it, rust-gaps-11)
        let mut lobby = None;
        if self.map_def["mode"].as_str() != Some("mini") {
            let k = (self.random() * POOL.len() as f64).floor() as usize;
            let pick = POOL[k.min(POOL.len() - 1)];
            if self.next.catalog.contains_key(pick.2) {
                self.change_map(pick.2);
            } else {
                self.custom_fetch(pick.2, None, super::custom::MapFor::PartyLobby);
                lobby = Some(pick.2);
            }
        }
        // (their arenas fetched now, for the rounds: custom.rs)
        for g in pick {
            if let Some(m) = POOL.iter().find(|m| m.0 == g) {
                for map in m.3 {
                    if !self.next.catalog.contains_key(*map) && lobby != Some(*map) {
                        self.custom_fetch(map, None, super::custom::MapFor::Hold);
                    }
                }
            }
        }
        false
    }
    /// startCountdown's Party: a new party at its first round, and each round a game of its own
    pub(crate) fn party_round_start(&mut self) {
        if !self.is_private || !self.settings["party"].is_object() {
            return;
        }
        self.party.only = self.settings["party"]["games"].as_array().map(|a| a.iter().filter_map(|g| g.as_str().map(String::from)).collect());
        if !self.party.live() {
            let r = self.settings["party"]["rounds"].as_u64().unwrap_or(8) as u32;
            self.party.begin(r);
            self.party_refresh(true);
        }
        let cur = self.map_def["mini"].as_str().unwrap_or("").to_string();
        let is_mini = self.map_def["mode"].as_str() == Some("mini");
        let keep = self.party.round == 0 && is_mini && self.party.next.is_empty() && self.party.only.as_ref().map_or(true, |o| o.contains(&cur));
        if !keep {
            let (mut game, mut map) = (self.party.next.clone(), self.party.next_map.clone());
            if game.is_empty() || !POOL.iter().any(|m| m.0 == game) {
                if let Some(e) = self.party_choose(&cur) {
                    game = e.0;
                    map = e.1;
                }
            }
            self.party.next.clear();
            self.party.next_map.clear();
            let own = POOL.iter().find(|m| m.0 == game).map(|m| m.2);
            let ahead = self.next.catalog.get(&map).filter(|e| e.map["mini"].as_str() == Some(game.as_str())).map(|_| map.clone());
            if let Some(id) = ahead.or(own.map(String::from)).filter(|id| self.next.catalog.contains_key(id) && Some(id.as_str()) != self.map_def["id"].as_str()) {
                self.change_map(&id);
            }
        }
        let g = self.map_def["mini"].as_str().unwrap_or("").to_string();
        self.party.round += 1;
        self.party.game = g.clone();
        self.party.recent.push(g);
        let keep_n = (POOL.len() - 1).clamp(1, 4);
        let n = self.party.recent.len();
        if n > keep_n {
            self.party.recent.drain(..n - keep_n);
        }
    }
    /// endGame's Party round: the next game planned, this round's points, the standings in the result, the break (or
    /// the party's winner)
    pub(crate) fn party_end(&mut self, result: &mut Value) {
        if !self.is_private || !self.party.live() || !self.settings["party"].is_object() {
            return;
        }
        let winner = result["winner"].as_u64().unwrap_or(0) as u8;
        let rank: Vec<Vec<u8>> = if self.mini.is_some() {
            self.mini_rank()
        } else {
            let rows = result["players"].as_array().cloned().unwrap_or_default();
            let ids = |w: bool| rows.iter().filter(|x| (x["team"].as_u64() == Some(winner as u64)) == w).filter_map(|x| x["id"].as_u64().map(|v| v as u8)).collect::<Vec<u8>>();
            [ids(true), ids(false)].into_iter().filter(|g| !g.is_empty()).collect()
        };
        let teams = POOL.iter().find(|m| Some(m.0) == self.map_def["mini"].as_str()).map_or(false, |m| m.1);
        if !self.party.over() {
            self.party_refresh(false);
            let cur = self.map_def["mini"].as_str().unwrap_or("").to_string();
            let e = self.party_choose(&cur);
            self.party.next = e.as_ref().map_or(String::new(), |e| e.0.clone());
            self.party.next_map = e.map_or(String::new(), |e| e.1);
            self.party_prefetch();
        }
        // (scored: everyone's last back to 0, each group's points)
        for r in self.party.table.iter_mut() {
            r.1.last = 0;
        }
        for (gi, g) in rank.iter().enumerate() {
            let pts = if teams { if gi == 0 { 3 } else { 1 } } else { PARTY_POINTS.get(gi).copied().unwrap_or(0) };
            for &id in g {
                let Some(i) = self.idx(id) else { continue };
                self.party_row(i, pts);
            }
        }
        for i in 0..self.players.len() {
            let p = &self.players[i];
            if p.spare || p.team == 0 {
                continue;
            }
            let k = self.party_key(i);
            if !self.party.table.iter().any(|r| r.0 == k) {
                self.party_row(i, 0);
            }
        }
        let won: Vec<String> = rank.first().map_or(vec![], |g| g.iter().map(|&id| self.idx(id).map_or("Someone".to_string(), |i| self.players[i].name.clone())).collect());
        self.party.played.push((self.party.game.clone(), won));
        result["party"] = self.party_view();
        if !self.party.over() {
            self.phase_ends = self.tick + PARTY_BREAK;
        } else if let Some(top) = result["party"]["table"].get(0).cloned() {
            self.system(&format!("{} wins the party with {} points.", top["name"].as_str().unwrap_or(""), top["pts"]), None);
        }
    }
    fn party_key(&self, i: usize) -> String {
        let p = &self.players[i];
        match (&p.bot, &p.ext.key) {
            (None, Some(k)) => k.clone(),
            _ => format!("p:{}", p.id),
        }
    }
    /// a player's row: their id, name and team now, and  more (this round's)
    fn party_row(&mut self, i: usize, pts: i64) {
        let k = self.party_key(i);
        let p = &self.players[i];
        let (id, name, team, bot) = (p.id, p.name.clone(), p.team, p.bot.is_some());
        let row = match self.party.table.iter_mut().find(|r| r.0 == k) {
            Some(r) => &mut r.1,
            None => {
                self.party.table.push((k, Row::default()));
                &mut self.party.table.last_mut().unwrap().1
            }
        };
        row.id = id;
        row.name = name;
        row.team = team;
        row.bot = row.bot || bot;
        row.pts += pts;
        row.last = pts;
    }
    /// Party.view: the standings (points, then this round's, then by name), the games played and their winners
    pub(crate) fn party_view(&self) -> Value {
        let mut rows: Vec<&(String, Row)> = self.party.table.iter().collect();
        rows.sort_by(|a, b| b.1.pts.cmp(&a.1.pts).then(b.1.last.cmp(&a.1.last)).then(a.1.name.to_lowercase().cmp(&b.1.name.to_lowercase())));
        let table: Vec<Value> = rows.iter().map(|(k, r)| { let mut v = json!({ "key": k, "id": r.id, "name": r.name, "team": r.team, "pts": r.pts, "last": r.last }); if r.bot { v["bot"] = json!(true); } v }).collect();
        let mut v = json!({ "round": self.party.round, "rounds": self.party.rounds, "game": self.party.game });
        if !self.party.next.is_empty() && !self.party.over() {
            v["next"] = json!(self.party.next);
        }
        v["table"] = json!(table);
        v["played"] = json!(self.party.played.iter().map(|(g, w)| json!({ "game": g, "won": w })).collect::<Vec<_>>());
        if self.party.over() {
            v["final"] = json!(true);
        }
        v
    }
    /// party_state written straight as text under "party" (statemsg.rs state_write)
    pub(crate) fn party_state_w(&self, s: &mut super::statemsg::Obj) {
        if self.party.live() && self.settings["party"].is_object() {
            s.obj("party", |v| {
                v.set("round", &self.party.round);
                v.set("rounds", &self.party.rounds);
                v.set("game", &self.party.game);
            });
        }
    }
    /// GameState.party while a party plays: its round, rounds and game
    pub(crate) fn party_state(&self) -> Option<Value> {
        (self.party.live() && self.settings["party"].is_object()).then(|| json!({ "round": self.party.round, "rounds": self.party.rounds, "game": self.party.game }))
    }
    /// the end screen over: a party not over goes straight into its next round (true), else it stops
    pub(crate) fn party_next(&mut self) -> bool {
        if self.is_private && self.settings["party"].is_object() && self.party.live() && !self.party.over() {
            self.start_countdown();
            return true;
        }
        if self.party.live() {
            self.party.stop();
        }
        false
    }
    /// the host's Start in a party's break: the next round now
    pub(crate) fn party_skip(&mut self) -> bool {
        if self.phase == PHASE_ENDED && self.settings["party"].is_object() && self.party.live() && !self.party.over() {
            self.phase_ends = self.phase_ends.min(self.tick + 1);
            return true;
        }
        false
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn party_games_with_bots() {
        // (a flat game the brain plays, and the gravity mini-games (gravbrain.rs GRAV_MINIS) with bots on; Boss fight's
        // and Dungeon's aren't in the pool)
        for g in ["keepaway", "freeze", "volley", "hoops", "heavyweights", "ledgearrows"] {
            assert!(super::party_game_ok(g, true), "{}", g);
            assert!(super::party_game_ok(g, false), "{}", g);
        }
        assert!(!super::party_game_ok("nosuch", false));
        // (custom-party-more: the five that joined, with bots and without)
        for g in ["koth", "survival", "jugg", "joust", "gungame"] {
            assert!(super::POOL.iter().any(|m| m.0 == g), "{} in the pool", g);
            assert!(super::party_game_ok(g, true) && super::party_game_ok(g, false), "{}", g);
        }
        // (rust-gaps-4: every game of the pool, with bots and without, so a party of every game plays here)
        for m in super::POOL.iter() {
            assert!(super::party_game_ok(m.0, true) && super::party_game_ok(m.0, false), "{}", m.0);
        }
    }
    #[test]
    fn party_pick_of_the_five() {
        // (custom-party-more: a host's pick of King of the hill and Joust plays those two on their own maps, not every game)
        let p = super::Party { only: Some(vec!["koth".into(), "joust".into()]), ..Default::default() };
        let e = p.entries();
        assert_eq!(e, vec![("koth".to_string(), "mini-summit".to_string()), ("joust".to_string(), "mini-lists".to_string())]);
        // (the pool's order is shared/minis partyPool()'s)
        let ids: Vec<&str> = super::POOL.iter().map(|m| m.0).collect();
        assert_eq!(&ids[..8], &["keepaway", "koth", "spleef", "potato", "chairs", "redlight", "survival", "freeze"]);
    }
    #[test]
    fn party_community_maps() {
        // (rust-gaps-11: World's pool, 60 at most, its maps beside the built-in arenas for the games played, kept through
        // a new party)
        let mut p = super::Party::default();
        let maps: Vec<_> = (0..70).map(|i| serde_json::json!({ "id": format!("u-c{i}"), "game": if i % 2 == 0 { "keepaway" } else { "nosuch" } })).collect();
        p.pool_answer(Some(&serde_json::json!({ "maps": maps })));
        assert_eq!(p.community.len(), 60);
        p.only = Some(vec!["keepaway".into(), "potato".into()]);
        p.begin(3);
        let e = p.entries();
        assert_eq!(e.len(), 2 + 30);
        assert_eq!(e[0], ("keepaway".to_string(), "mini-courtyard".to_string()));
        assert!(e[2..].iter().all(|x| x.0 == "keepaway" && x.1.starts_with("u-c")));
        p.pool_answer(Some(&serde_json::json!({ "error": "x" })));
        assert!(p.community.is_empty());
    }
    /// room.ts partyRefresh: an ask at a party's start, then none within three minutes unless forced (tb-rooms' clock)
    #[test]
    fn party_refresh_once_in_three_minutes() {
        let map: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let base: serde_json::Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        let mut room = super::Room::from_map(&map, &base, &[]).expect("map engine");
        room.party_refresh(false);
        assert!(room.party.ask && room.party.asked.is_some(), "the first: asked");
        room.party.ask = false;
        room.party_refresh(false);
        assert!(!room.party.ask, "again at once: not asked");
        room.party.asked = room.party.asked.map(|t| t - 180_001.0);
        room.party_refresh(false);
        assert!(room.party.ask, "three minutes on: asked");
        room.party.ask = false;
        room.party_refresh(true);
        assert!(room.party.ask, "forced: asked");
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/party.rs"] pub(crate) mod test_party;
