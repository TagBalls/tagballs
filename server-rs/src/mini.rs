//! Party mini-games (server/minis with shared/minis): a map whose mode is 'mini' plays its game (MapDef.mini) when
//! tb-rooms has it. base.ts Mini is the frame every game shares: points by player, who is out, the HUD line and a line
//! of one's own, the game's data on the wire (the state's `mode`), the round set up from the reset (setup) and on from
//! the countdown, its own length at the start (MiniDef.secs: a public game, Party mode, or a custom game left at the
//! default time), its rules after each step while the game is live, the buzzer ending it, and the ranking the end
//! screen and the record carry (the result's `mode`: rows of id, place and points).
//! Played so far: Keep-away (core.ts KeepAway), Freeze tag (groupB.ts FreezeTag), Gold rush (groupC.ts GoldRush);
//! Musical chairs, Paint the floor and Recall (mini2.rs); Hot potato, Red light and Spleef (mini3.rs); Hockey (hockey.rs); Dodgeball (dodge.rs); Wisp (wisp.rs); King of the hill (koth.rs); Joust, Survival waves, Simon says, Tilt maze and Basketball (mini4.rs; its ball is egg.rs's 'hoop' variant); Volleyball, Sand volleyball and Water volleyball (volley.rs); Heavyweights (hw.rs); Juggernaut and Gun game (mini5.rs); Arrows, Death arrows and Ledge arrows (mini6.rs); Boostball (boostball.rs, its arena shell.rs); Skate rink (its arena and park: shell.rs, terrain.rs); Herding and Curling on the map's crates (mini7.rs); Bowling (mini8.rs); Cannon wars (mini9.rs, its cannons cannon.rs). An elimination game (Musical chairs) puts a popped ball out for
//! the round (no respawn), a newcomer mid-round waits, and the last one in wins.
//! No bots: Node's room thinks for a mini-game's bots itself (the game's botTarget and botKeys, bot.ts; the brain plays
//! flag maps only), so tb-rooms' mini-games are people only (people_only), as its other modes.
use super::*;
use serde_json::json;

/// shared/mapGame.ts GAME_DEFAULTS.timeLimitMin: a custom game left at it plays the game's own length
const DEFAULT_TIME_MIN: u32 = 6;

/// the games tb-rooms plays, with their MiniDef's teams and secs (shared/minis), and whether a pop puts you out for
/// the round (the game's `elimination`)
const GAMES: [(&str, bool, u32, bool); 37] = [("dungeon", false, 120, false), ("bossfight", false, 120, false), ("knockout", false, 60, true), ("spleef", false, 60, true), ("potato", false, 60, true), ("redlight", false, 60, false), ("keepaway", false, 60, false), ("freeze", true, 60, false), ("gold", true, 60, false), ("chairs", false, 65, true), ("paint", true, 50, false), ("memory", false, 75, false), ("hockey", true, 90, false), ("dodge", true, 60, true), ("wisp", true, 90, false), ("koth", false, 90, false), ("joust", false, 90, false), ("survival", false, 100, true), ("simon", false, 110, true), ("tilt", false, 100, false), ("hoops", true, 90, false), ("volley", true, 75, false), ("heavyweights", false, 150, true), ("jugg", false, 100, false), ("gungame", false, 120, false), ("arrows", false, 90, true), ("deatharrows", false, 60, true), ("ledgearrows", false, 75, true), ("boostball", true, 180, false), ("skate", false, 180, false), ("herd", true, 90, false), ("curling", true, 90, false), ("bowling", false, 90, false), ("cannons", true, 120, false), ("sandvolley", true, 210, false), ("watervolley", true, 210, false), ("builder", false, 600, false)];


/// MiniDef.teams: a game of two teams (else everyone for themselves)
pub(crate) fn teams(id: &str) -> bool {
    GAMES.iter().any(|g| g.0 == id && g.1)
}
/// is this game one tb-rooms plays (funvote.rs, the recorder's catalog)
pub(crate) fn plays(id: &str) -> bool {
    GAMES.iter().any(|g| g.0 == id)
}

/// map.ts isSolidChar
pub(crate) fn solid_char(c: Option<char>) -> bool {
    matches!(c, None | Some('#' | '=' | '~' | '&' | '$' | '+' | '¦' | '£' | '¢' | '¥' | '¿' | '©'))
}

/// Keep-away (core.ts KEEP and KeepData): the ball's holder (0: loose), where it lies, when the holder can be robbed
#[derive(Clone, Debug, Default)]
pub(crate) struct Keep {
    h: u8,
    x: f64,
    y: f64,
    safe: u32,
}
/// KEEP.grab, speed, safe
const KEEP_GRAB: f64 = 0.75;
const KEEP_SPEED: f64 = 0.92;
const KEEP_SAFE: u32 = 60;

/// Freeze tag (groupB.ts FREEZE and FreezeTag's own maps, in their insertion order)
#[derive(Clone, Debug, Default)]
pub(crate) struct Freeze {
    frozen: Vec<u8>,
    froze_at: Vec<(u8, u32)>,
    thawing: Vec<(u8, u32)>,
    shown: Vec<(u8, u32)>,
    orig: Vec<(u8, u8)>,
}
const FREEZE_CHASER: u8 = 1;
const FREEZE_RUNNER: u8 = 2;
const FREEZE_HOLD: u32 = 200;
const FREEZE_CHASER_SPEED: f64 = 0.8;
const FREEZE_THAW_AFTER: u32 = 15 * 60;
const FREEZE_THAW_TICKS: u32 = 2 * 60;
const FREEZE_THAW_REACH: f64 = 1.3;
const FREEZE_MIN_CHASERS: usize = 2;

/// Gold rush (groupC.ts GOLD, GOLD_COINS, GOLD_BACK, GOLD_DROP)
#[derive(Clone, Debug, Default)]
pub(crate) struct Gold {
    coins: Vec<(f64, f64, u32)>,
    carry: Vec<(u8, u32)>,
    banked: [u32; 2],
    due: Vec<u32>,
    spots: Vec<(f64, f64)>,
}
const GOLD_COINS: usize = 10;
const GOLD_BACK: u32 = 120;
const GOLD_DROP: u32 = 45;
const GOLD_MOST: u32 = 5;
const GOLD_PER: f64 = 0.04;
const GOLD_PICK: f64 = 0.62;

#[derive(Clone, Debug)]
pub(crate) enum Game {
    Keep(Keep),
    Freeze(Freeze),
    Gold(Gold),
    Chairs(super::mini2::Chairs),
    Paint(super::mini2::Paint),
    Memory(super::mini2::Memory),
    Potato(super::mini3::Potato),
    Red(super::mini3::Red),
    Spleef(super::mini3::Spleef),
    Hockey(super::hockey::Hockey),
    Dodge(super::dodge::Dodge),
    Wisp(super::wisp::Wisp),
    Koth(super::koth::Koth),
    Joust(super::mini4::Joust),
    Survival(super::mini4::Survival),
    Simon(super::mini4::Simon),
    Tilt(super::mini4::Tilt),
    Hoops,
    Volley(super::volley::Volley),
    Hw(super::hw::Hw),
    Jugg(super::mini5::Jugg),
    Gun(super::mini5::Gun),
    Arrows(super::mini6::Arrows),
    Knockout(super::knock::KnockMini),
    Bb(super::boostball::Bb),
    /// Skate rink (groupM.ts SkateRink): free skating, nothing scores, nobody is out
    Skate,
    /// Herding and Curling, on the map's crates (mini7.rs)
    Herd(super::mini7::Herd),
    Curling,
    /// Dungeon (and Boss fight, its side view: dungeon.rs)
    Dungeon(super::dungeon::Dungeon),

    /// Bowling (mini8.rs)
    Bowl(super::mini8::Bowl),
    /// Cannon wars (mini9.rs)
    Cannons(super::mini9::Cannons),
    /// Builder run (builder.rs)
    Builder(Box<super::builder::Builder>),
}

/// base.ts Mini's own state, and the game's
#[derive(Clone, Debug)]
pub struct Mini {
    id: String,
    pub(crate) teams: bool,
    secs: u32,
    /// base.ts elimination
    elim: bool,
    /// points by player id (a Map: its insertion order)
    pts: Vec<(u8, i64)>,
    /// out this round, in the order they went
    pub(crate) outs: Vec<u8>,
    pub(crate) hud: String,
    pub(crate) mine: Option<Vec<(u8, String)>>,
    /// the game's data as last published (Freeze tag, Gold rush); Keep-away's is its Keep
    pub(crate) data: Option<Value>,
    pub(crate) on: bool,
    prepared: bool,
    pub(crate) game: Game,
}

impl Mini {
    /// the points by player id, in the Map's order
    pub(crate) fn pts_list(&self) -> &[(u8, i64)] {
        &self.pts
    }
    /// the game's id
    pub(crate) fn id(&self) -> &str {
        &self.id
    }
    /// pts.set(id, n)
    pub(crate) fn set_pts(&mut self, id: u8, n: i64) {
        match self.pts.iter_mut().find(|x| x.0 == id) {
            Some(x) => x.1 = n,
            None => self.pts.push((id, n)),
        }
    }
}

/// a map's mini-game, when its mode is 'mini' and tb-rooms plays its game
pub(crate) fn create(map: &Value) -> Option<Mini> {
    if map["mode"].as_str() != Some("mini") {
        return None;
    }
    let id = map["mini"].as_str()?;
    let &(id, teams, secs, elim) = GAMES.iter().find(|g| g.0 == id)?;
    let game = match id {
        "keepaway" => Game::Keep(Keep::default()),
        "freeze" => Game::Freeze(Freeze::default()),
        "gold" => Game::Gold(Gold::default()),
        "chairs" => Game::Chairs(Default::default()),
        "paint" => Game::Paint(Default::default()),
        "potato" => Game::Potato(Default::default()),
        "redlight" => Game::Red(Default::default()),
        "spleef" => Game::Spleef(Default::default()),
        "hockey" => Game::Hockey(Default::default()),
        "dodge" => Game::Dodge(Default::default()),
        "wisp" => Game::Wisp(Default::default()),
        "koth" => Game::Koth(Default::default()),
        "joust" => Game::Joust(Default::default()),
        "survival" => Game::Survival(Default::default()),
        "simon" => Game::Simon(Default::default()),
        "tilt" => Game::Tilt(Default::default()),
        "hoops" => Game::Hoops,
        "volley" | "sandvolley" | "watervolley" => Game::Volley(super::volley::Volley::of(super::volley::kind_of(id).unwrap_or(0))),
        "heavyweights" => Game::Hw(Default::default()),
        "jugg" => Game::Jugg(Default::default()),
        "gungame" => Game::Gun(Default::default()),
        "arrows" | "deatharrows" | "ledgearrows" => Game::Arrows(Default::default()),
        "knockout" => Game::Knockout(super::knock::KnockMini::of(&map["tiles"].as_array().map_or(vec![], |r| r.iter().map(|x| x.as_str().unwrap_or("").chars().collect()).collect::<Vec<Vec<char>>>()))),
        "boostball" => Game::Bb(Default::default()),
        "skate" => Game::Skate,
        "herd" => Game::Herd(Default::default()),
        "curling" => Game::Curling,
        "dungeon" | "bossfight" => Game::Dungeon(Default::default()),

        "bowling" => Game::Bowl(Default::default()),
        "cannons" => Game::Cannons(Default::default()),
        "builder" => Game::Builder(Default::default()),
        _ => Game::Memory(Default::default()),
    };
    Some(Mini { id: id.to_string(), teams, secs, elim, pts: vec![], outs: vec![], hud: String::new(), mine: None, data: None, on: false, prepared: false, game })
}

pub(crate) fn get(v: &[(u8, u32)], id: u8) -> Option<u32> {
    v.iter().find(|x| x.0 == id).map(|x| x.1)
}
pub(crate) fn set(v: &mut Vec<(u8, u32)>, id: u8, n: u32) {
    match v.iter_mut().find(|x| x.0 == id) {
        Some(x) => x.1 = n,
        None => v.push((id, n)),
    }
}
fn del<T>(v: &mut Vec<(u8, T)>, id: u8) -> bool {
    let n = v.len();
    v.retain(|x| x.0 != id);
    v.len() != n
}
/// a JavaScript object's own keys by player id: integer keys come first, ascending, whatever order they were set in
/// (the state's `mine` and `pts`: a second ball out before a first one, rust-minimaps)
pub(crate) fn id_order(o: serde_json::Map<String, Value>) -> serde_json::Map<String, Value> {
    let mut v: Vec<(String, Value)> = o.into_iter().collect();
    v.sort_by_key(|(k, _)| k.parse::<u64>().map_or((1, 0), |n| (0, n)));
    v.into_iter().collect()
}
thread_local! {
    /// (mini_state_w's ids for `mine` and `pts`, kept between ticks)
    static MINI_IDS: std::cell::RefCell<Vec<(u8, usize)>> = const { std::cell::RefCell::new(Vec::new()) };
}
/// a number as JavaScript writes it (statemsg.rs jn)
pub(crate) fn jn(v: f64) -> Value {
    super::statemsg::jn(v)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    pub(crate) fn mini_counting(&self) -> bool {
        self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME
    }
    /// playing(): everyone on a team, in the players' order (spare balls aren't anyone: a user's map's map balls,
    /// spares.rs, rust-minimaps)
    pub(crate) fn mini_playing(&self) -> Vec<usize> {
        (0..self.players.len()).filter(|&k| self.players[k].team != 0 && !self.players[k].spare).collect()
    }
    /// live(): playing, alive, with a ball
    pub(crate) fn mini_live(&self) -> Vec<usize> {
        (0..self.players.len()).filter(|&k| self.players[k].team != 0 && !self.players[k].spare && self.players[k].alive && self.players[k].h >= 0).collect()
    }
    pub(crate) fn mini_pos(&self, k: usize) -> (f64, f64) {
        let b = self.sim.body(self.players[k].h);
        (b.px, b.py)
    }
    pub(crate) fn mini_add(&mut self, id: u8, n: i64) {
        let m = self.mini.as_mut().unwrap();
        match m.pts.iter_mut().find(|x| x.0 == id) {
            Some(x) => x.1 += n,
            None => m.pts.push((id, n)),
        }
    }
    /// ModeHooks.end: the game over now
    pub(crate) fn mini_end(&mut self) {
        // (free play, a sandbox: nothing ends, the mode starts over)
        if self.free_playing {
            return self.free_play();
        }
        if self.mini_counting() {
            self.end_game();
        }
    }
    /// marksOf(mapDef, kind): the map's Mode pieces of a kind, (x, y)
    pub(crate) fn mini_marks(&self, k: &str) -> Vec<(f64, f64)> {
        self.map_def["marks"].as_array().map_or(vec![], |a| a.iter().filter(|m| m["k"].as_str() == Some(k)).map(|m| (m["x"].as_f64().unwrap_or(0.0), m["y"].as_f64().unwrap_or(0.0))).collect())
    }
    /// openTiles(ok): open floor tiles (no wall within a tile, no spike on it), their middles, row by row
    fn mini_open_tiles(&self, ok: &dyn Fn(&Room, i32, i32) -> bool) -> Vec<(f64, f64)> {
        let (w, h) = (self.w, self.h);
        let at = |x: i32, y: i32| if y < 0 || x < 0 { None } else { self.grid.get(y as usize).and_then(|r| r.get(x as usize)).copied() };
        let mut out = vec![];
        for y in 1..h - 1 {
            for x in 1..w - 1 {
                let mut good = true;
                'n: for dy in -1..=1 {
                    for dx in -1..=1 {
                        if solid_char(Some(at(x + dx, y + dy).unwrap_or('#'))) {
                            good = false;
                            break 'n;
                        }
                    }
                }
                if good && !self.by_cell.get((y * w + x) as usize).map_or(false, |c| c.iter().any(|&i| self.feats[i].kind == FeatKind::Spike)) && ok(self, x, y) {
                    out.push((x as f64 + 0.5, y as f64 + 0.5));
                }
            }
        }
        out
    }
    /// openTiles() with no test: every open floor tile
    pub(crate) fn mini_open_floor(&self) -> Vec<(f64, f64)> {
        self.mini_open_tiles(&|_, _, _| true)
    }
    /// byCell[cell] holds a feature of this kind (an index past the grid holds none, as JavaScript's undefined)
    fn mini_cell_has(&self, cell: i64, kind: FeatKind, team: Option<u8>) -> bool {
        cell >= 0 && self.by_cell.get(cell as usize).map_or(false, |c| c.iter().any(|&i| self.feats[i].kind == kind && team.map_or(true, |t| self.feats[i].team == t)))
    }

    /// state(): the state's `mode`
    /// mini_state written straight as text under "mode" (statemsg.rs state_write); false: no mini-game here. `mine`
    /// and `pts` as id_order leaves them: one entry an id (the last set wins, in its place), ids ascending
    pub(crate) fn mini_state_w(&self, s: &mut super::statemsg::Obj) -> bool {
        use super::statemsg::{num_keys, JsonWrite, Jn, Obj};
        let Some(m) = self.mini.as_ref() else { return false };
        s.obj("mode", |v| {
            v.set("k", "mini");
            v.set("id", &m.id);
            if !m.on {
                return;
            }
            if !m.hud.is_empty() {
                v.set("hud", &m.hud);
            }
            MINI_IDS.with(|ids| {
                let mut ids = ids.borrow_mut();
                // (id, usize::MAX: the out line; else its place in mine or pts)
                let put = |ids: &mut Vec<(u8, usize)>, id: u8, k: usize| match ids.iter_mut().find(|e| e.0 == id) {
                    Some(e) => e.1 = k,
                    None => ids.push((id, k)),
                };
                if m.mine.is_some() || !m.outs.is_empty() {
                    ids.clear();
                    for id in &m.outs {
                        put(&mut ids, *id, usize::MAX);
                    }
                    for (k, (id, _)) in m.mine.iter().flatten().enumerate() {
                        put(&mut ids, *id, k);
                    }
                    ids.sort_unstable_by_key(|e| e.0);
                    let mine = m.mine.as_deref().unwrap_or(&[]);
                    num_keys(v.key("mine"), ids.iter().map(|e| (e.0 as u64, e.1)), |o, k| if k == usize::MAX { "You’re out. Watch the rest.".json_write(o) } else { mine[k].1.json_write(o) });
                }
                if !m.pts.is_empty() {
                    ids.clear();
                    for (k, (id, _)) in m.pts.iter().enumerate() {
                        put(&mut ids, *id, k);
                    }
                    ids.sort_unstable_by_key(|e| e.0);
                    num_keys(v.key("pts"), ids.iter().map(|e| (e.0 as u64, e.1)), |o, k| m.pts[k].1.json_write(o));
                }
            });
            if !m.outs.is_empty() {
                v.set("out", &m.outs);
            }
            match &m.game {
                Game::Keep(d) if m.prepared || m.data.is_some() => {
                    let mut o = Obj::open(v.key("data"));
                    o.set("h", &d.h);
                    o.set("x", &Jn(d.x));
                    o.set("y", &Jn(d.y));
                    o.set("safe", &d.safe);
                    o.close();
                }
                Game::Chairs(c) if m.prepared => c.data_w(v.key("data")),
                Game::Potato(p) if m.prepared => p.data_w(v.key("data")),
                Game::Red(r) if m.prepared => r.data_w(v.key("data")),
                _ => {
                    if let Some(d) = &m.data {
                        v.set("data", d);
                    }
                }
            }
        });
        true
    }
    pub(crate) fn mini_state(&self) -> Option<Value> {
        let m = self.mini.as_ref()?;
        if !m.on {
            return Some(json!({ "k": "mini", "id": m.id }));
        }
        let mut v = json!({ "k": "mini", "id": m.id });
        if !m.hud.is_empty() {
            v["hud"] = json!(m.hud);
        }
        if m.mine.is_some() || !m.outs.is_empty() {
            let mut o = serde_json::Map::new();
            for id in &m.outs {
                o.insert(id.to_string(), json!("You’re out. Watch the rest."));
            }
            for (id, s) in m.mine.iter().flatten() {
                o.insert(id.to_string(), json!(s));
            }
            v["mine"] = Value::Object(id_order(o));
        }
        if !m.pts.is_empty() {
            v["pts"] = Value::Object(id_order(m.pts.iter().map(|(id, n)| (id.to_string(), json!(n))).collect()));
        }
        if !m.outs.is_empty() {
            v["out"] = json!(m.outs);
        }
        let data = match &m.game {
            Game::Keep(d) if m.prepared || m.data.is_some() => Some(json!({ "h": d.h, "x": jn(d.x), "y": jn(d.y), "safe": d.safe })),
            Game::Chairs(c) if m.prepared => Some(c.data()),
            Game::Potato(p) if m.prepared => Some(p.data()),
            Game::Red(r) if m.prepared => Some(r.data()),
            _ => m.data.clone(),
        };
        if let Some(d) = data {
            v["data"] = d;
        }
        Some(v)
    }
    /// prepare(): the game's own fresh state, once a round
    fn mini_prepare(&mut self) {
        if self.mini.as_ref().map_or(true, |m| m.prepared) {
            return;
        }
        self.mini.as_mut().unwrap().prepared = true;
        self.mini_setup();
    }
    /// reset(): a new round (the lobby, or just before a countdown)
    pub(crate) fn mini_reset(&mut self) {
        let Some(m) = self.mini.as_mut() else { return };
        m.prepared = false;
        m.on = false;
        m.pts.clear();
        m.outs.clear();
        m.hud.clear();
        m.mine = None;
        self.mini_prepare();
    }
    /// setup(): each game's fresh state
    fn mini_setup(&mut self) {
        match self.mini.as_ref().map(|m| &m.game) {
            Some(Game::Keep(_)) => {
                let (x, y) = self.keep_spot();
                let m = self.mini.as_mut().unwrap();
                m.game = Game::Keep(Keep { h: 0, x, y, safe: 0 });
                m.hud = "Grab the ball".into();
            }
            Some(Game::Freeze(_)) => self.freeze_setup(),
            Some(Game::Gold(_)) => self.gold_setup(),
            Some(Game::Chairs(_)) => self.chairs_setup(),
            Some(Game::Paint(_)) => self.paint_setup(),
            Some(Game::Memory(_)) => self.memory_setup(),
            Some(Game::Potato(_)) => self.mini.as_mut().unwrap().game = Game::Potato(Default::default()),
            Some(Game::Red(_)) => self.mini.as_mut().unwrap().game = Game::Red(Default::default()),
            Some(Game::Spleef(_)) => self.spleef_setup(),
            Some(Game::Hockey(_)) => self.hockey_setup(),
            Some(Game::Dodge(_)) => self.dodge_setup(),
            Some(Game::Wisp(_)) => self.wisp_setup(),
            Some(Game::Koth(_)) => self.koth_setup(),
            Some(Game::Joust(_)) => self.joust_setup(),
            Some(Game::Survival(_)) => self.survival_setup(),
            Some(Game::Simon(_)) => self.simon_setup(),
            Some(Game::Tilt(_)) => self.tilt_setup(),
            Some(Game::Hoops) => self.hoops_setup(),
            Some(Game::Volley(_)) => self.volley_setup(),
            Some(Game::Hw(_)) => self.hw_setup(),
            Some(Game::Jugg(_)) => self.jugg_setup(),
            Some(Game::Gun(_)) => self.gun_setup(),
            Some(Game::Arrows(_)) => self.arrows_setup(),
            Some(Game::Knockout(_)) => self.knockout_setup(),
            Some(Game::Bb(_)) => self.bb_setup(),
            Some(Game::Skate) => {
                let m = self.mini.as_mut().unwrap();
                m.data = None;
                m.hud = "Free skate".into();
            }
            Some(Game::Herd(_)) => self.herd_setup(),
            Some(Game::Curling) => self.curling_setup(),
            Some(Game::Dungeon(_)) => self.dg_setup(),

            Some(Game::Bowl(_)) => self.bowl_setup(),
            Some(Game::Cannons(_)) => self.cw_setup(),
            Some(Game::Builder(_)) => self.builder_setup(),
            None => {}
        }
    }
    /// countdown(): the round on
    pub(crate) fn mini_countdown(&mut self) {
        if self.mini.is_none() {
            return;
        }
        self.mini_prepare();
        self.mini.as_mut().unwrap().on = true;
        match self.mini.as_ref().unwrap().game {
            Game::Freeze(_) => self.freeze_countdown(),
            Game::Memory(_) => self.memory_countdown(),
            Game::Bb(_) => self.bb_kickoff_spots(),
            Game::Bowl(_) => self.bowl_countdown(),
            _ => {}
        }
    }
    /// start(): play begins, the game's own length in a public game (or Party mode, or a custom game left at the
    /// default time)
    pub(crate) fn mini_start(&mut self) {
        if self.mini.is_none() {
            return;
        }
        self.mini_prepare();
        let m = self.mini.as_mut().unwrap();
        m.on = true;
        let secs = m.secs;
        // (a party's round always plays the game's own length: base.ts)
        if self.phase_ends > 0 && (self.settings["party"].is_object() || !self.is_private || self.time_limit_min == DEFAULT_TIME_MIN) {
            self.phase_ends = self.tick + secs * 60;
        }
        // (begin(): the game's own start)
        match self.mini.as_ref().unwrap().game {
            Game::Chairs(_) => self.chairs_begin(),
            Game::Memory(_) => self.memory_begin(),
            Game::Potato(_) => self.potato_begin(),
            Game::Red(_) => self.red_begin(),
            Game::Spleef(_) => self.spleef_begin(),
            Game::Hockey(_) => self.hockey_place(),
            Game::Wisp(_) => self.wisp_place(),
            Game::Koth(_) => self.koth_begin(),
            Game::Joust(_) => self.joust_begin(),
            Game::Survival(_) => self.survival_begin(),
            Game::Simon(_) => self.simon_begin(),
            Game::Volley(_) => self.volley_begin(),
            Game::Hw(_) => self.hw_begin(),
            Game::Jugg(_) => self.jugg_begin(),
            Game::Gun(_) => self.gun_begin(),
            Game::Knockout(_) => self.knockout_begin(),
            Game::Bb(_) => self.bb_begin(),
            Game::Herd(_) => self.herd_begin(),
            Game::Curling => self.curling_begin(),
            Game::Dungeon(_) => self.dg_begin(),

            Game::Bowl(_) => self.bowl_begin(),
            Game::Cannons(_) => self.cw_begin(),
            Game::Builder(_) => self.builder_begin(),
            _ => {}
        }
    }
    /// afterStep(): the game's rules while the round is live
    pub(crate) fn mini_after_step(&mut self) {
        // (Boostball's own afterStep: the big ball's height and hits every tick, before the frame's step)
        if matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Bb(_))) {
            self.bb_after_rules();
        }
        // (Spleef's own afterStep runs first, whether the round is on or not)
        if matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Spleef(_))) {
            self.spleef_before();
            self.spleef_keys();
        }
        // (Hockey's and Wisp's own afterStep: the puck, the spirit wait on their spots through the countdown)
        if self.phase == PHASE_COUNTDOWN {
            match self.mini.as_ref().map(|m| &m.game) {
                Some(Game::Hockey(_)) => self.hockey_place(),
                Some(Game::Wisp(_)) => self.wisp_place(),
                Some(Game::Volley(_)) => self.volley_countdown_hold(),
                _ => {}
            }
        }
        let Some(m) = self.mini.as_ref() else { return };
        if !m.on || !self.mini_counting() {
            return;
        }
        let elim = m.elim;
        match m.game {
            Game::Keep(_) => self.keep_step(),
            Game::Freeze(_) => self.freeze_step(),
            Game::Gold(_) => self.gold_step(),
            Game::Chairs(_) => self.chairs_step(),
            Game::Paint(_) => self.paint_step(),
            Game::Memory(_) => self.memory_step(),
            Game::Potato(_) => self.potato_step(),
            Game::Red(_) => self.red_step(),
            Game::Spleef(_) => self.spleef_step(),
            Game::Hockey(_) => self.hockey_step(),
            Game::Dodge(_) => self.dodge_step(),
            Game::Wisp(_) => self.wisp_step(),
            Game::Koth(_) => self.koth_step(),
            Game::Joust(_) => self.joust_step(),
            Game::Survival(_) => self.survival_step(),
            Game::Simon(_) => self.simon_step(),
            Game::Tilt(_) => self.tilt_step(),
            Game::Hoops => self.hoops_step(),
            Game::Volley(_) => self.volley_step(),
            Game::Hw(_) => self.hw_step(),
            Game::Jugg(_) => self.jugg_step(),
            Game::Gun(_) => self.gun_step(),
            Game::Arrows(_) => self.arrows_step(),
            Game::Knockout(_) => self.knockout_step(),
            Game::Bb(_) => self.bb_step_rules(),
            Game::Skate => {}
            Game::Herd(_) => self.herd_step(),
            Game::Curling => self.curling_step(),
            Game::Dungeon(_) => self.dg_step(),

            Game::Bowl(_) => self.bowl_step(),
            Game::Cannons(_) => self.cw_step(),
            Game::Builder(_) => self.builder_step(),
        }
        // (Heavyweights decides its round's end itself every tick: no checkLast, hw.rs)
        if elim && self.tick % 10 == 0 && !matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Hw(_))) {
            self.mini_check_last();
        }
    }
    /// inRound(p): not out this round
    pub(crate) fn mini_in_round(&self, id: u8) -> bool {
        self.mini.as_ref().map_or(true, |m| !m.outs.contains(&id))
    }
    /// outNow(p)
    pub(crate) fn mini_out_now(&mut self, id: u8) {
        let m = self.mini.as_mut().unwrap();
        if !m.outs.contains(&id) {
            m.outs.push(id);
        }
    }
    /// checkLast(): an elimination game's last ball (or team) in wins; nobody left, a draw
    fn mini_check_last(&mut self) {
        let all = self.mini_playing();
        if all.len() < 2 {
            return;
        }
        let left: Vec<usize> = all.into_iter().filter(|&k| self.mini_in_round(self.players[k].id)).collect();
        let teams = self.mini.as_ref().unwrap().teams;
        let mut ts: Vec<u8> = left.iter().map(|&k| self.players[k].team).collect();
        ts.dedup();
        ts.sort();
        ts.dedup();
        if left.len() <= 1 || (teams && ts.len() <= 1) {
            let w = if left.len() == 1 {
                format!("{} wins.", self.players[left[0]].name)
            } else if !left.is_empty() && teams {
                format!("{} wins.", match self.players[left[0]].team { 1 => "Red", 2 => "Blue", _ => "Nobody" })
            } else {
                "Nobody left.".to_string()
            };
            self.system(&w, None);
            self.mini_end();
        }
    }
    /// mayRespawn(p): an elimination game keeps a ball that's out off the field for the round
    pub(crate) fn mini_may_respawn(&self, i: usize) -> bool {
        let Some(m) = self.mini.as_ref() else { return true };
        // (Tilt maze's own: home for the round, mini4.rs)
        if matches!(m.game, Game::Tilt(_)) {
            return self.tilt_may_respawn(self.players[i].id);
        }
        !(m.elim && m.on && self.mini_counting() && m.outs.contains(&self.players[i].id))
    }
    /// hold(p): this ball holds still (Recall while the path shows; Hockey's line-up)
    pub(crate) fn mini_hold(&self, _i: usize) -> bool {
        if let Some(v) = self.pred_mode(_i, predict_modes::PRED_HOLD) {
            return v;
        }
        match self.mini.as_ref().map(|m| (m.on, &m.game)) {
            Some((true, Game::Memory(d))) => self.tick < d.show_until,
            Some((_, Game::Hockey(d))) => self.tick < d.hold_until,
            Some((_, Game::Hw(_))) => self.hw_hold(_i),
            Some((_, Game::Bb(_))) => self.bb_hold(),
            Some((_, Game::Bowl(_))) => self.bowl_hold(_i),
            Some((_, Game::Cannons(_))) => self.cw_hold(),
            Some((true, Game::Builder(_))) => self.builder_hold(_i),
            _ => false,
        }
    }
    /// touchAll: every touch between live balls comes to the game, teammates' too
    pub(crate) fn mini_touch_all(&self) -> bool {
        self.mini.as_ref().map_or(false, |m| matches!(m.game, Game::Keep(_) | Game::Freeze(_) | Game::Potato(_) | Game::Joust(_) | Game::Hw(_) | Game::Jugg(_) | Game::Gun(_) | Game::Bowl(_)))
    }
    /// touch(a, b): the game's touch (the room's tag rules never apply)
    pub(crate) fn mini_touch(&mut self, a: usize, b: usize) {
        let Some(m) = self.mini.as_ref() else { return };
        // (Heavyweights notes every touch, the round on or not: hw.rs)
        if matches!(m.game, Game::Hw(_)) {
            return self.hw_touch(a, b);
        }
        if !m.on || !self.mini_counting() {
            return;
        }
        match m.game {
            Game::Keep(_) => self.keep_touch(a, b),
            Game::Freeze(_) => self.freeze_touch(a, b),
            Game::Gold(_) => self.gold_touch(a, b),
            Game::Potato(_) => self.potato_touch(a, b),
            Game::Joust(_) => self.joust_touch(a, b),
            Game::Jugg(_) => self.jugg_touch(a, b),
            Game::Gun(_) => self.gun_touch(a, b),
            // (base.ts touch: nothing, and no tags)
            _ => {}
        }
    }
    /// speedScale(p)
    pub(crate) fn mini_speed_scale(&self, i: usize) -> Option<f64> {
        // (a predictor's: the page's share, infect_speed_scale)
        if self.pred.is_some() {
            return None;
        }
        let m = self.mini.as_ref()?;
        let p = &self.players[i];
        match &m.game {
            Game::Keep(d) => (d.h == p.id).then_some(KEEP_SPEED),
            Game::Freeze(_) => (p.team == FREEZE_CHASER).then_some(FREEZE_CHASER_SPEED),
            Game::Jugg(_) => self.jugg_speed_scale(i),
            Game::Gold(g) => get(&g.carry, p.id).filter(|&n| n > 0).map(|n| 1.0 - GOLD_PER * n.min(GOLD_MOST) as f64),
            Game::Dungeon(_) => self.dg_speed_scale(i),
            _ => None,
        }
    }
    /// onPop(p, cause, by)
    pub(crate) fn mini_on_pop(&mut self, i: usize, cause: &'static str, by: Option<usize>) {
        let id = self.players[i].id;
        // (Juggernaut's own: the next juggernaut, mini5.rs)
        if matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Jugg(_))) {
            let at = (self.players[i].h >= 0).then(|| self.mini_pos(i));
            return self.jugg_on_pop(id, at, cause, by);
        }
        // (Builder run's own: a rescue or a lost prize, builder.rs)
        if self.builder_on() {
            return self.builder_on_pop(id, cause);
        }
        let counting = self.mini_counting();
        let Some(m) = self.mini.as_mut() else { return };
        if m.elim && m.on && counting && cause != "leave" && !m.outs.contains(&id) {
            m.outs.push(id);
        }
        if let Game::Freeze(f) = &mut m.game {
            if let Some(k) = f.frozen.iter().position(|&x| x == id) {
                f.frozen.remove(k);
                self.freeze_publish();
            }
        }
        // (Dodgeball's: the count again, dodge.rs)
        if matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Dodge(_))) {
            self.dodge_count();
        }
        // (Dungeon's: health to nothing and a death, dungeon.rs)
        if self.dg_on() {
            self.dg_on_pop(id, cause);
        }
    }
    /// joined(p): someone in mid-round of an elimination game waits for the next one
    pub(crate) fn mini_joined(&mut self, id: u8) {
        // (Bowling's own: a lane, mini8.rs)
        if matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Bowl(_))) {
            return self.bowl_joined(id);
        }
        // (Gun game: someone in mid-round starts at the bottom, mini5.rs)
        if matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Gun(_))) {
            self.gun_joined(id);
        }
        // (Dungeon: a hero for them, dungeon.rs)
        if self.dg_on() {
            self.dg_joined(id);
        }
        let Some(m) = self.mini.as_ref() else { return };
        if m.elim && m.on && self.mini_counting() && self.phase != PHASE_COUNTDOWN {
            self.mini_out_now(id);
            if let Some(i) = self.idx(id).filter(|&i| self.players[i].alive) {
                self.pop(i, None, "leave", None);
            }
        }
    }
    /// left(p): someone left a team, or the room
    pub(crate) fn mini_left(&mut self, id: u8) {
        // (Heavyweights' own: their wins and their place in the round, hw.rs)
        self.hw_left(id);
        // (Juggernaut's: the juggernaut leaving is its pop, mini5.rs)
        if matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Jugg(_))) {
            self.mini.as_mut().unwrap().pts.retain(|x| x.0 != id);
            let at = self.idx(id).filter(|&k| self.players[k].h >= 0).map(|k| self.mini_pos(k));
            return self.jugg_on_pop(id, at, "leave", None);
        }
        // (Bowling's own: off their lane, after base.ts left, mini8.rs)
        if matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Bowl(_))) {
            self.mini.as_mut().unwrap().pts.retain(|x| x.0 != id);
            return self.bowl_left(id);
        }
        let Some(m) = self.mini.as_mut() else { return };
        // (base.ts left forgets their points; Gold rush's own left doesn't call it)
        if !matches!(m.game, Game::Gold(_)) {
            m.pts.retain(|x| x.0 != id);
        }
        match &mut m.game {
            Game::Freeze(f) => {
                if let Some(k) = f.frozen.iter().position(|&x| x == id) {
                    f.frozen.remove(k);
                    self.freeze_publish();
                }
            }
            Game::Gold(g) => {
                del(&mut g.carry, id);
            }
            Game::Dungeon(_) => self.dg_left(id),
            Game::Builder(_) => self.builder_left(id),
            _ => {}
        }
    }
    /// timeUp(): the buzzer ends the round (handled: true)
    pub(crate) fn mini_time_up(&mut self) -> bool {
        let Some(m) = self.mini.as_ref() else { return false };
        match m.game {
            Game::Freeze(_) => {
                let free: Vec<usize> = self.freeze_runners().into_iter().filter(|&k| !self.freeze_is_frozen(self.players[k].id)).collect();
                if !free.is_empty() {
                    let text = if free.len() == 1 { "Time. One runner still free. Blue wins.".to_string() } else { format!("Time. {} runners still free. Blue wins.", free.len()) };
                    self.system(&text, None);
                }
                if self.mini_counting() {
                    for k in free {
                        self.players[k].ext.stats.captures += 1;
                    }
                }
            }
            Game::Gold(_) => {
                let b = self.gold().banked;
                let w = if b[0] > b[1] { 1 } else if b[1] > b[0] { 2 } else { 0 };
                self.system(if w == 1 { "Red banked more." } else if w == 2 { "Blue banked more." } else { "Even on gold." }, None);
            }
            Game::Paint(_) => self.paint_time_up(),
            // (Dungeon's own: the run lost, if it hasn't ended, dungeon.rs)
            Game::Dungeon(_) => self.dg_time_up(),
            // (Builder run's: the cast in progress stops, builder.rs)
            Game::Builder(_) => self.builder_time_up(),
            // (Boostball's own: overtime on a tie, boostball.rs)
            Game::Bb(_) => {
                self.bb_time_up();
                return true;
            }
            // (Herding's and Curling's own: the last count, mini7.rs)
            Game::Herd(_) => {
                self.herd_time_up();
                return true;
            }
            Game::Curling => {
                self.curling_time_up();
                return true;
            }
            _ => {}
        }
        self.mini_end();
        true
    }
    /// rank(): best first, players who tie together
    pub(crate) fn mini_rank(&self) -> Vec<Vec<u8>> {
        let m = self.mini.as_ref().unwrap();
        let all = self.mini_playing();
        let by_team = |red: u32, blue: u32| -> Vec<Vec<u8>> {
            let r: Vec<u8> = all.iter().filter(|&&k| self.players[k].team == 1).map(|&k| self.players[k].id).collect();
            let b: Vec<u8> = all.iter().filter(|&&k| self.players[k].team == 2).map(|&k| self.players[k].id).collect();
            if red == blue {
                return [[r, b].concat()].into_iter().filter(|g| !g.is_empty()).collect();
            }
            (if red > blue { [r, b] } else { [b, r] }).into_iter().filter(|g| !g.is_empty()).collect()
        };
        match &m.game {
            Game::Gold(g) => return by_team(g.banked[0], g.banked[1]),
            Game::Paint(p) => return if self.n_teams() > 2 { self.paint_rank4(&all) } else { by_team(p.count[0], p.count[1]) },
            Game::Memory(d) => return self.memory_rank(d),
            Game::Red(d) => return self.red_rank(d),
            Game::Hockey(_) | Game::Wisp(_) | Game::Bb(_) | Game::Curling | Game::Cannons(_) => return self.hockey_rank(),
            Game::Herd(_) => return self.herd_rank(),
            Game::Bowl(_) => return self.bowl_rank(),
            Game::Dodge(_) => return self.dodge_rank(),
            Game::Tilt(_) => return self.tilt_rank(),
            Game::Hoops | Game::Volley(_) => return self.hoops_rank(),
            Game::Hw(_) => return self.hw_rank(),
            Game::Dungeon(_) => return self.dg_rank(),
            _ => {}
        }
        if m.elim {
            let mut groups: Vec<Vec<u8>> = vec![];
            let left: Vec<u8> = all.iter().map(|&k| self.players[k].id).filter(|id| !m.outs.contains(id)).collect();
            if !left.is_empty() {
                groups.push(left);
            }
            for &o in m.outs.iter().rev() {
                if all.iter().any(|&k| self.players[k].id == o) {
                    groups.push(vec![o]);
                }
            }
            if !m.teams {
                return groups;
            }
            // (teamsFold: everyone on the best-placed team together)
            let team_of = |id: u8| self.idx(id).map_or(0, |k| self.players[k].team);
            let mut order: Vec<u8> = vec![];
            for g in &groups {
                for &id in g {
                    if !order.contains(&team_of(id)) {
                        order.push(team_of(id));
                    }
                }
            }
            return order.into_iter().map(|t| all.iter().filter(|&&k| self.players[k].team == t).map(|&k| self.players[k].id).collect()).collect();
        }
        if !m.pts.is_empty() || !m.teams {
            let mut by: Vec<(i64, Vec<u8>)> = vec![];
            for &k in &all {
                let v = if m.teams { self.mini_team_pts(self.players[k].team) } else { m.pts.iter().find(|x| x.0 == self.players[k].id).map_or(0, |x| x.1) };
                match by.iter_mut().find(|x| x.0 == v) {
                    Some(x) => x.1.push(self.players[k].id),
                    None => by.push((v, vec![self.players[k].id])),
                }
            }
            by.sort_by(|a, b| b.0.cmp(&a.0));
            return by.into_iter().map(|x| x.1).collect();
        }
        let w = self.mini_winner().unwrap_or(0);
        [all.iter().filter(|&&k| self.players[k].team == w).map(|&k| self.players[k].id).collect::<Vec<u8>>(), all.iter().filter(|&&k| self.players[k].team != w).map(|&k| self.players[k].id).collect()].into_iter().filter(|g| !g.is_empty()).collect()
    }
    fn mini_team_pts(&self, team: u8) -> i64 {
        let m = self.mini.as_ref().unwrap();
        self.mini_playing().into_iter().filter(|&k| self.players[k].team == team).map(|k| m.pts.iter().find(|x| x.0 == self.players[k].id).map_or(0, |x| x.1)).sum()
    }
    /// winner()
    pub(crate) fn mini_winner(&self) -> Option<u8> {
        let m = self.mini.as_ref()?;
        match &m.game {
            Game::Freeze(_) => {
                let rs = self.freeze_runners();
                return Some(if rs.is_empty() || rs.iter().all(|&k| self.freeze_is_frozen(self.players[k].id)) { FREEZE_CHASER } else { FREEZE_RUNNER });
            }
            Game::Gold(g) => return Some(if g.banked[0] > g.banked[1] { 1 } else if g.banked[1] > g.banked[0] { 2 } else { 0 }),
            Game::Paint(_) => return Some(self.paint_winner()),
            Game::Hockey(_) | Game::Wisp(_) | Game::Bb(_) | Game::Curling | Game::Cannons(_) => return Some(self.hockey_winner()),
            Game::Herd(_) => return Some(self.herd_winner()),
            Game::Dodge(_) => return Some(self.dodge_winner()),
            Game::Hoops | Game::Volley(_) => return Some(self.hoops_winner()),
            Game::Hw(_) => return Some(self.hw_winner()),
            // (co-op: nobody's team won)
            Game::Dungeon(_) => return Some(0),
            _ => {}
        }
        let rank = self.mini_rank();
        let top = rank.first().cloned().unwrap_or_default();
        if top.is_empty() {
            return Some(0);
        }
        let team_of = |id: u8| self.idx(id).map_or(0, |k| self.players[k].team);
        if m.teams {
            return Some(team_of(top[0]));
        }
        Some(if top.len() == 1 { team_of(top[0]) } else { 0 })
    }
    /// result(): the end screen's `mode`
    pub(crate) fn mini_result(&self) -> Option<Value> {
        let m = self.mini.as_ref()?;
        // (Basketball's own: places only)
        if matches!(m.game, Game::Hoops | Game::Volley(_)) {
            return Some(self.hoops_result());
        }
        // (Dungeon's own: co-op places and gold, dungeon.rs)
        if matches!(m.game, Game::Dungeon(_)) {
            return Some(self.dg_result());
        }
        let mut rows = vec![];
        let mut place = 1;
        for g in self.mini_rank() {
            for &id in &g {
                let mut r = json!({ "id": id, "place": place });
                if let Some(x) = m.pts.iter().find(|x| x.0 == id) {
                    r["pts"] = json!(x.1);
                }
                rows.push(r);
            }
            place += g.len();
        }
        Some(json!({ "k": "mini", "id": m.id, "teams": m.teams, "rows": rows }))
    }

    // ---------- Keep-away ----------

    fn keep(&self) -> &Keep {
        match &self.mini.as_ref().unwrap().game {
            Game::Keep(d) => d,
            _ => unreachable!(),
        }
    }
    fn keep_mut(&mut self) -> &mut Keep {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Keep(d) => d,
            _ => unreachable!(),
        }
    }
    /// spot(): a ball spot (Mode pieces), else the middle of the map
    fn keep_spot(&self) -> (f64, f64) {
        self.mini_marks("ball").first().copied().unwrap_or((self.w as f64 / 2.0, self.h as f64 / 2.0))
    }
    fn keep_give(&mut self, k: usize, by: Option<usize>) {
        let (id, t) = (self.players[k].id, self.tick);
        let d = self.keep_mut();
        d.h = id;
        d.safe = t + KEEP_SAFE;
        self.events.push(Event::Mode { what: "turn", id, by: by.map(|b| self.players[b].id), n: None });
    }
    fn keep_step(&mut self) {
        let d = self.keep().clone();
        let h = if d.h != 0 { self.idx(d.h) } else { None };
        if d.h != 0 && h.map_or(true, |k| !self.players[k].alive || self.players[k].h < 0) {
            // (the holder popped or left: the ball drops where they were)
            let (x, y) = match h.filter(|&k| self.players[k].h >= 0) {
                Some(k) => self.mini_pos(k),
                None => self.keep_spot(),
            };
            *self.keep_mut() = Keep { h: 0, x, y, safe: 0 };
        }
        if self.keep().h == 0 {
            let (bx, by) = (self.keep().x, self.keep().y);
            for k in self.mini_live() {
                let (x, y) = self.mini_pos(k);
                if js_hypot(x - bx, y - by) < KEEP_GRAB {
                    self.keep_give(k, None);
                    break;
                }
            }
        } else if let Some(k) = h {
            if self.tick % 60 == 0 {
                let id = self.players[k].id;
                self.mini_add(id, 1);
            }
        }
        if self.tick % 15 == 0 {
            let hh = self.keep().h;
            let hud = match self.idx(hh).filter(|_| hh != 0) {
                Some(k) => {
                    let id = self.players[k].id;
                    let n = self.mini.as_ref().unwrap().pts.iter().find(|x| x.0 == id).map_or(0, |x| x.1);
                    format!("{} has it · {n}", self.players[k].name)
                }
                None => "Grab the ball".into(),
            };
            self.mini.as_mut().unwrap().hud = hud;
        }
    }
    fn keep_touch(&mut self, a: usize, b: usize) {
        let d = self.keep();
        if self.tick < d.safe {
            return;
        }
        if self.players[a].id == d.h {
            self.keep_give(b, Some(a));
        } else if self.players[b].id == d.h {
            self.keep_give(a, Some(b));
        }
    }

    // ---------- Freeze tag ----------

    fn freeze(&self) -> &Freeze {
        match &self.mini.as_ref().unwrap().game {
            Game::Freeze(f) => f,
            _ => unreachable!(),
        }
    }
    fn freeze_mut(&mut self) -> &mut Freeze {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Freeze(f) => f,
            _ => unreachable!(),
        }
    }
    fn freeze_is_frozen(&self, id: u8) -> bool {
        self.freeze().frozen.contains(&id)
    }
    fn freeze_runners(&self) -> Vec<usize> {
        self.mini_playing().into_iter().filter(|&k| self.players[k].team == FREEZE_RUNNER).collect()
    }
    /// setup(): nobody frozen, everyone back on the team they had before the countdown
    fn freeze_setup(&mut self) {
        // (unfreezeAll)
        let frozen = std::mem::take(&mut self.freeze_mut().frozen);
        for id in frozen {
            if let Some(k) = self.idx(id) {
                if self.players[k].h >= 0 {
                    self.players[k].frozen = 0;
                }
            }
        }
        self.freeze_mut().thawing.clear();
        self.freeze_mut().shown.clear();
        let orig = std::mem::take(&mut self.freeze_mut().orig);
        for (id, team) in orig {
            if let Some(k) = self.idx(id) {
                if self.players[k].team != 0 && self.players[k].team != team {
                    self.mode_team(k, team);
                    self.mode_respawn(k);
                }
            }
        }
        self.freeze_publish();
    }
    /// countdown(): a third chase (at least two from three players), the rest run
    fn freeze_countdown(&mut self) {
        let all = self.mini_playing();
        if all.len() < 2 {
            return;
        }
        for &k in &all {
            let (id, team) = (self.players[k].id, self.players[k].team);
            let f = self.freeze_mut();
            match f.orig.iter_mut().find(|o| o.0 == id) {
                Some(o) => o.1 = team,
                None => f.orig.push((id, team)),
            }
        }
        let n = if all.len() >= 3 { FREEZE_MIN_CHASERS.max(js_round(all.len() as f64 / 3.0) as usize) } else { 1 };
        // (sort(() => Math.random() - 0.5) as V8 runs it, nextgame.rs)
        let mut shuffled = all.clone();
        super::nextgame::v8_random_sort(&mut shuffled, &mut || self.random());
        let chasers: Vec<usize> = shuffled[..n.min(shuffled.len())].to_vec();
        for &k in &all {
            let want = if chasers.contains(&k) { FREEZE_CHASER } else { FREEZE_RUNNER };
            if self.players[k].team != want {
                self.mode_team(k, want);
            }
            self.mode_respawn(k);
        }
        self.freeze_publish();
    }
    /// publish(): the data, the HUD, the score (frozen against free), each frozen runner's own line
    fn freeze_publish(&mut self) {
        let t = self.tick;
        let f = self.freeze().clone();
        let mut p = serde_json::Map::new();
        let mut a = serde_json::Map::new();
        let mut mine = vec![];
        for &id in &f.frozen {
            let k = get(&f.shown, id).unwrap_or(0);
            if k != 0 {
                p.insert(id.to_string(), jn(k as f64 / 10.0));
            }
            let at = get(&f.froze_at, id).unwrap_or(t);
            a.insert(id.to_string(), json!(at + FREEZE_THAW_AFTER));
            let line = if k > 0 {
                let s = (((1.0 - k as f64 / 10.0) * FREEZE_THAW_TICKS as f64) / 60.0).ceil().max(1.0);
                format!("Frozen. Thawing · {s} s")
            } else {
                let s = (((at + FREEZE_THAW_AFTER) as f64 - t as f64) / 60.0).ceil().max(1.0);
                format!("Frozen. Thaws in {s} s")
            };
            mine.push((id, line));
        }
        let rs = self.freeze_runners();
        let free = rs.iter().filter(|&&k| !f.frozen.contains(&self.players[k].id)).count();
        let hud = if rs.is_empty() { "No runners".to_string() } else { format!("{free} of {} runners free", rs.len()) };
        self.score = [(rs.len() - free) as u32, free as u32];
        let m = self.mini.as_mut().unwrap();
        m.data = Some(json!({ "f": f.frozen, "p": p, "a": a }));
        m.hud = hud;
        m.mine = Some(mine);
    }
    fn freeze_freeze(&mut self, r: usize, by: usize) {
        if self.players[r].h < 0 {
            return;
        }
        let (rid, t) = (self.players[r].id, self.tick);
        let f = self.freeze_mut();
        if !f.frozen.contains(&rid) {
            f.frozen.push(rid);
        }
        set(&mut f.froze_at, rid, t);
        self.players[r].frozen = FREEZE_HOLD;
        let h = self.players[r].h;
        self.sim.set_velocity(h, 0.0, 0.0);
        if self.mini_counting() {
            self.players[by].ext.stats.tags += 1;
            self.players[r].ext.stats.pops += 1;
        }
        self.events.push(Event::Mode { what: "turn", id: rid, by: Some(self.players[by].id), n: None });
        self.freeze_publish();
    }
    fn freeze_thaw(&mut self, r: usize, by: Option<usize>) {
        let rid = self.players[r].id;
        let f = self.freeze_mut();
        f.frozen.retain(|&x| x != rid);
        del(&mut f.thawing, rid);
        del(&mut f.shown, rid);
        if self.players[r].h >= 0 {
            self.players[r].frozen = 0;
        }
        if let Some(b) = by.filter(|_| self.mini_counting()) {
            self.players[b].ext.stats.returns += 1;
        }
        self.events.push(Event::Mode { what: "round", id: rid, by: by.map(|b| self.players[b].id), n: None });
        self.freeze_publish();
    }
    fn freeze_touch(&mut self, a: usize, b: usize) {
        let (ta, tb) = (self.players[a].team, self.players[b].team);
        if ta == tb {
            return;
        }
        let c = if ta == FREEZE_CHASER { Some(a) } else if tb == FREEZE_CHASER { Some(b) } else { None };
        let r = if c == Some(a) { b } else { a };
        if let Some(c) = c {
            if self.players[r].team == FREEZE_RUNNER && !self.freeze_is_frozen(self.players[r].id) {
                self.freeze_freeze(r, c);
            }
        }
    }
    /// handover(): fewer chasers than two mid-round, a free runner takes over (a bot first)
    fn freeze_handover(&mut self) {
        let all = self.mini_playing();
        if all.len() < 3 {
            return;
        }
        if all.iter().filter(|&&k| self.players[k].team == FREEZE_CHASER).count() >= FREEZE_MIN_CHASERS {
            return;
        }
        let mut free: Vec<usize> = all.iter().copied().filter(|&k| self.players[k].team == FREEZE_RUNNER && !self.freeze_is_frozen(self.players[k].id)).collect();
        if free.len() < 2 {
            return;
        }
        // (a stable sort, bots first)
        free.sort_by_key(|&k| if self.players[k].bot.is_some() { 0 } else { 1 });
        let p = free[0];
        self.mode_team(p, FREEZE_CHASER);
        let name = self.players[p].name.clone();
        self.system(&format!("{name} chases now."), None);
        self.freeze_publish();
    }
    /// thawer(f): the nearest free runner touching (or nearly) a frozen one
    fn freeze_thawer(&self, f: usize) -> Option<usize> {
        if self.players[f].h < 0 {
            return None;
        }
        let (qx, qy) = self.mini_pos(f);
        let (mut best, mut bd) = (None, FREEZE_THAW_REACH);
        for r in self.freeze_runners() {
            let p = &self.players[r];
            if r == f || self.freeze_is_frozen(p.id) || !p.alive || p.h < 0 {
                continue;
            }
            let (ox, oy) = self.mini_pos(r);
            let d = js_hypot(ox - qx, oy - qy);
            if d <= bd {
                best = Some(r);
                bd = d;
            }
        }
        best
    }
    fn freeze_step(&mut self) {
        if self.tick % 30 == 0 && self.mini_counting() {
            self.freeze_handover();
        }
        let ids = self.freeze().frozen.clone();
        for id in ids {
            let Some(k) = self.idx(id).filter(|&k| self.players[k].team == FREEZE_RUNNER) else {
                self.freeze_mut().frozen.retain(|&x| x != id);
                continue;
            };
            let at = get(&self.freeze().froze_at, id).unwrap_or(self.tick);
            if self.tick - at >= FREEZE_THAW_AFTER {
                self.freeze_thaw(k, None);
                continue;
            }
            if self.players[k].alive && self.players[k].h >= 0 {
                self.players[k].frozen = self.players[k].frozen.max(FREEZE_HOLD - 20);
            }
            let helper = if self.mini_counting() { self.freeze_thawer(k) } else { None };
            let was = get(&self.freeze().thawing, id).unwrap_or(0) as i64;
            let n = (was + if helper.is_some() { 1 } else { -2 }).clamp(0, FREEZE_THAW_TICKS as i64) as u32;
            set(&mut self.freeze_mut().thawing, id, n);
            if helper.is_some() && n >= FREEZE_THAW_TICKS {
                self.freeze_thaw(k, helper);
                continue;
            }
            let shown = ((n as f64 / FREEZE_THAW_TICKS as f64) * 10.0).floor() as u32;
            if shown != get(&self.freeze().shown, id).unwrap_or(0) {
                set(&mut self.freeze_mut().shown, id, shown);
                self.freeze_publish();
            }
        }
        if self.tick % 10 != 0 {
            return;
        }
        let rs = self.freeze_runners();
        if !rs.is_empty() && self.mini_playing().iter().any(|&k| self.players[k].team == FREEZE_CHASER) && rs.iter().all(|&k| self.freeze_is_frozen(self.players[k].id)) {
            self.system("Every runner is frozen. Red wins.", None);
            self.mini_end();
            return;
        }
        if (self.tick % 60 == 0 && !self.freeze().frozen.is_empty()) || self.tick % 30 == 0 {
            self.freeze_publish();
        }
    }

    // ---------- Gold rush ----------

    /// (the bot brain, brainx.rs) groupC.ts GoldRush.botExtra: the coins exactly, {"c":[[x, y, at], ...]}
    pub(crate) fn gold_brain_x(&self) -> String {
        let c: Vec<String> = self.gold().coins.iter().map(|c| format!("[{},{},{}]", js_num(c.0), js_num(c.1), c.2)).collect();
        format!("{{\"c\":[{}]}}", c.join(","))
    }
    fn gold(&self) -> &Gold {
        match &self.mini.as_ref().unwrap().game {
            Game::Gold(g) => g,
            _ => unreachable!(),
        }
    }
    fn gold_mut(&mut self) -> &mut Gold {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Gold(g) => g,
            _ => unreachable!(),
        }
    }
    /// setup(): coin spots (Mode pieces, else open floor two tiles clear of any end zone), the coins down
    fn gold_setup(&mut self) {
        let placed = self.mini_marks("coin");
        let spots = if !placed.is_empty() {
            placed
        } else {
            self.mini_open_tiles(&|r: &Room, x, y| {
                for dy in -2..=2 {
                    for dx in -2..=2 {
                        if r.mini_cell_has(((y + dy) * r.w + x + dx) as i64, FeatKind::Endzone, None) {
                            return false;
                        }
                    }
                }
                true
            })
        };
        *self.gold_mut() = Gold { spots, ..Default::default() };
        for _ in 0..GOLD_COINS {
            self.gold_place(0);
        }
        self.gold_publish();
    }
    fn gold_place(&mut self, at: u32) {
        for _ in 0..30 {
            let n = self.gold().spots.len();
            let i = (self.random() * n as f64).floor() as usize;
            let Some(&(sx, sy)) = self.gold().spots.get(i) else { return };
            if self.gold().coins.iter().all(|c| js_hypot(c.0 - sx, c.1 - sy) > 2.5) {
                self.gold_mut().coins.push((sx, sy, at));
                return;
            }
        }
    }
    fn gold_publish(&mut self) {
        let r2 = |v: f64| js_round(v * 100.0) / 100.0;
        let g = self.gold();
        let c: Vec<Value> = g.coins.iter().flat_map(|c| [jn(r2(c.0)), jn(r2(c.1)), json!(c.2)]).collect();
        let h: serde_json::Map<String, Value> = g.carry.iter().filter(|x| x.1 > 0).map(|x| (x.0.to_string(), json!(x.1))).collect();
        let b = g.banked;
        let m = self.mini.as_mut().unwrap();
        m.data = Some(json!({ "c": c, "h": h, "b": b }));
        m.hud = format!("Red {} · Blue {} banked", b[0], b[1]);
        self.score = b;
    }
    fn gold_in_zone(&self, k: usize) -> bool {
        let (x, y) = self.mini_pos(k);
        self.mini_cell_has(y.floor() as i64 * self.w as i64 + x.floor() as i64, FeatKind::Endzone, Some(self.players[k].team))
    }
    fn gold_step(&mut self) {
        let mut changed = false;
        while self.gold().due.first().map_or(false, |&d| d <= self.tick) {
            self.gold_mut().due.remove(0);
            let t = self.tick;
            self.gold_place(t);
            changed = true;
        }
        for k in self.mini_live() {
            let (qx, qy) = self.mini_pos(k);
            let id = self.players[k].id;
            let mut n = get(&self.gold().carry, id).unwrap_or(0);
            let mut i = 0;
            while i < self.gold().coins.len() && n < GOLD_MOST {
                let c = self.gold().coins[i];
                if self.tick < c.2 || js_hypot(c.0 - qx, c.1 - qy) > GOLD_PICK {
                    i += 1;
                    continue;
                }
                self.gold_mut().coins.remove(i);
                n += 1;
                self.events.push(Event::Mode { what: "coin", id, by: None, n: Some(n as i64) });
                let t = self.tick;
                let g = self.gold_mut();
                if g.coins.len() + g.due.len() < GOLD_COINS {
                    g.due.push(t + GOLD_BACK);
                }
                changed = true;
            }
            if n > 0 && self.gold_in_zone(k) {
                let team = self.players[k].team;
                self.gold_mut().banked[if team == 1 { 0 } else { 1 }] += n;
                self.mini_add(id, n as i64);
                self.events.push(Event::Mode { what: "cp", id, by: None, n: Some(n as i64) });
                n = 0;
                changed = true;
            }
            set(&mut self.gold_mut().carry, id, n);
        }
        if changed {
            self.gold_publish();
        }
    }
    /// touch(): an enemy's touch makes a carrier drop every coin round where they were
    fn gold_touch(&mut self, a: usize, b: usize) {
        if self.players[a].team == self.players[b].team {
            return;
        }
        for (p, o) in [(a, b), (b, a)] {
            let id = self.players[p].id;
            let n = get(&self.gold().carry, id).unwrap_or(0);
            if n == 0 || self.players[p].h < 0 {
                continue;
            }
            let (qx, qy) = self.mini_pos(p);
            for i in 0..n {
                let ang = (i as f64 / n as f64) * std::f64::consts::PI * 2.0 + self.tick as f64 * 0.7;
                let (x, y) = (qx + crate::jsmath::cos(ang) * 0.9, qy + crate::jsmath::sin(ang) * 0.9);
                // (m.grid[floor(y)]?.[floor(x)]: a wall's '#' keeps it on the carrier)
                let ok = if x < 0.0 || y < 0.0 { None } else { self.grid.get(y.floor() as usize).and_then(|r| r.get(x.floor() as usize)).copied() };
                let here = ok.map_or(false, |c| c != '#');
                let t = self.tick + GOLD_DROP;
                self.gold_mut().coins.push(if here { (x, y, t) } else { (qx, qy, t) });
            }
            set(&mut self.gold_mut().carry, id, 0);
            self.events.push(Event::Mode { what: "turn", id, by: Some(self.players[o].id), n: Some(n as i64) });
            self.gold_publish();
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};
    /// (rust-minimaps) the state's `mine` and `pts` as a JavaScript object orders them: integer keys ascending, whatever
    /// order they were set in (a ball 3 out before ball 2)
    #[test]
    fn id_order_as_js() {
        let mut o = serde_json::Map::new();
        for k in ["3", "2", "10", "x"] {
            o.insert(k.to_string(), json!(1));
        }
        let keys: Vec<String> = super::id_order(o).keys().cloned().collect();
        assert_eq!(keys, vec!["2", "3", "10", "x"]);
        let v: Value = json!({ "3": 1, "2": 1 });
        assert_eq!(serde_json::to_string(&Value::Object(super::id_order(v.as_object().unwrap().clone()))).unwrap(), r#"{"2":1,"3":1}"#);
    }
}
