//! Party mini-games: Dungeon and Boss fight (server/minis/dungeon.ts, shared/minis/dungeon.ts; mini.rs is the frame).
//! A co-op run: everyone in the game is on the same side, whatever their color. The party rolls room by room through
//! the map's layout (the built-in maps' own, else one room of the whole map with a few foes), each room's foes waking
//! as the party walks in, its door (button walls) opening once it's clear; the boss at the end. Space is a dash that
//! hurts what it touches (the Dash powerup kept charged, safe from hits while it lasts); the 'throw' message (on its
//! input tick, as Dodgeball's) fires a bolt. Kills give XP (levels: more health and harder hits) and drop loot. Spikes
//! and saws hurt and push you off instead of popping (ownHazards). A popped ball comes back at the room's start; all
//! down at once costs one of the party's lives, none left ends the run. No clock.
//! The foes are balls of the game's own, ids FOE_ID0 and up, made with createBall and fitted to their kind (fitFoe),
//! driven by keys through applyInput like any ball (their AI: the flow field, chasing, spitting, charging, nests, the
//! Warden's and Stoneback's attack patterns); they ride the snapshot after the egg (the mode's snaps) and the run rides
//! the state's data (shots, waves and rocks as pure sums of the tick, worked out on both sides).
//! Boss fight is the same game on a side-view arena (Stoneback: stomps, shock waves, rocks, lava, platforms by phase).
//! Bots: Dungeon's think in the bot brain (brainx.rs MODES_B: the block's "x" carries the foes, rooms cleared, heroes'
//! health and the loot as they are now, dg_brain_x); their bolts are the room's own (botBolts, as Node's room fires them
//! whoever thinks for the keys). Boss fight's are not played: the brain skips side-view maps, so it is people only.
use super::mini::Game;
/// stompOn: a ball falling (vy before the step, down positive) lands on a foe's top half (shared with the Stomp rule)
use super::stomp::stomp_on;
use super::*;
use serde_json::json;
use std::collections::HashMap;

/// constants.ts KEY_UP, KEY_DOWN, KEY_LEFT, KEY_RIGHT
const KEY_UP: u32 = 1;
const KEY_DOWN: u32 = 2;
const KEY_LEFT: u32 = 4;
const KEY_RIGHT: u32 = 8;
/// constants.ts NIMBLE (a foe on a Nimble side-view map: gravity.rs has the same)
const NM_RUN: f64 = 8.0;
const NM_ACCEL: f64 = 70.0;
const NM_STOP: f64 = 80.0;
const NM_AIR_ACCEL: f64 = 28.0;
const NM_AIR_STOP: f64 = 6.0;
const NM_FALL_MUL: f64 = 1.5;
const NM_MAX_FALL: f64 = 18.0;
/// FOE_ID0, FOE_IDS: the foes' ids in the snapshot
pub const FOE_ID0: u8 = 200;
const FOE_IDS: u8 = 48;
/// DG.hero
const HERO_HP: f64 = 100.0;
const HERO_DMG: f64 = 12.0;
const LV_HP: f64 = 15.0;
const LV_DMG: f64 = 3.0;
const HERO_SAFE: u32 = 45;
/// DG.strike
const STRIKE_TICKS: u32 = 14;
const STRIKE_REACH: f64 = 0.3;
const STRIKE_KNOCK: f64 = 9.0;
/// DG.bolt
const BOLT_SPEED: f64 = 15.0;
const BOLT_RADIUS: f64 = 0.18;
const BOLT_SHARE: f64 = 0.6;
const BOLT_REST: u32 = 24;
const BOLT_LIFE: u32 = 120;
/// DG.shot.radius, SPIT
const SHOT_RADIUS: f64 = 0.24;
const SPIT_SPEED: f64 = 6.0;
const SPIT_DMG: f64 = 10.0;
const LIVES: i64 = 3;
/// DG.loot
const LOOT_REACH: f64 = 0.85;
const LOOT_LIFE: u32 = 30 * 60;
const LOOT_HEAL: f64 = 30.0;
const LOOT_DMG: f64 = 4.0;
const LOOT_SPD: f64 = 0.1;
const LOOT_SPD_MAX: f64 = 3.0;
const LOOT_SHIELD: f64 = 40.0;
const STOMP_UP: f64 = 13.0;
const LAVA_DMG: f64 = 14.0;
/// DG.hazard
const HAZ_SHARE: f64 = 0.35;
const HAZ_KNOCK: f64 = 8.0;
const HAZ_SAFE: u32 = 60;
/// ROCK_WARN, ROCK_G
const ROCK_WARN: u32 = 66;
const ROCK_G: f64 = 26.0;
/// CHARGE
const CHARGE_BRUTE: f64 = 2.4;
const CHARGE_WARDEN: f64 = 2.2;
const CHARGE_STONEBACK: f64 = 1.45;
/// physics.ts PHYS.ballFriction, wallRestitution (fitFoe takes the constants, not the room's)
const PHYS_BALL_FRICTION: f64 = 0.5;
const PHYS_WALL_RESTITUTION: f64 = 0.2;

/// foe states
const FS_MOVE: u8 = 0;
const FS_WIND: u8 = 1;
const FS_CHARGE: u8 = 2;
const FS_STUN: u8 = 3;
const FS_REST: u8 = 4;

const GRUB: usize = 0;
const SPITTER: usize = 1;
const BRUTE: usize = 2;
const NEST: usize = 3;
const WARDEN: usize = 4;
const STONEBACK: usize = 5;
/// FOES: id, name, r, hp, speed, touch, xp, gold, dens, boss
struct FoeDef {
    k: &'static str,
    name: &'static str,
    r: f64,
    hp: f64,
    speed: f64,
    touch: f64,
    xp: f64,
    gold: f64,
    dens: f64,
    boss: bool,
}
const FOES: [FoeDef; 6] = [
    FoeDef { k: "grub", name: "Grub", r: 0.4, hp: 26.0, speed: 0.72, touch: 8.0, xp: 4.0, gold: 1.0, dens: 1.0, boss: false },
    FoeDef { k: "spitter", name: "Spitter", r: 0.42, hp: 20.0, speed: 0.55, touch: 5.0, xp: 6.0, gold: 2.0, dens: 1.0, boss: false },
    FoeDef { k: "brute", name: "Brute", r: 0.62, hp: 80.0, speed: 0.5, touch: 10.0, xp: 14.0, gold: 4.0, dens: 1.6, boss: false },
    FoeDef { k: "nest", name: "Nest", r: 0.72, hp: 70.0, speed: 0.0, touch: 0.0, xp: 16.0, gold: 5.0, dens: 40.0, boss: false },
    FoeDef { k: "warden", name: "The Warden", r: 1.25, hp: 520.0, speed: 0.45, touch: 15.0, xp: 0.0, gold: 40.0, dens: 3.0, boss: true },
    FoeDef { k: "stoneback", name: "Stoneback", r: 1.5, hp: 420.0, speed: 0.35, touch: 15.0, xp: 0.0, gold: 40.0, dens: 4.0, boss: true },
];

/// the keys for a way (8 ways)
fn keys_for(ux: f64, uy: f64) -> u32 {
    let mut k = 0;
    if ux > 0.38 {
        k |= KEY_RIGHT;
    } else if ux < -0.38 {
        k |= KEY_LEFT;
    }
    if uy > 0.38 {
        k |= KEY_DOWN;
    } else if uy < -0.38 {
        k |= KEY_UP;
    }
    k
}
/// the way those keys push
fn way_of(k: u32) -> (f64, f64) {
    let x = (if k & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if k & KEY_LEFT != 0 { 1.0 } else { 0.0 });
    let y = (if k & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if k & KEY_UP != 0 { 1.0 } else { 0.0 });
    let l = js_hypot(x, y);
    let l = if l == 0.0 { 1.0 } else { l };
    (x / l, y / l)
}
/// r2: to the hundredth, as Math.round does
fn r2(v: f64) -> f64 {
    js_round(v * 100.0) / 100.0
}
fn jn(v: f64) -> Value {
    super::statemsg::jn(v)
}
/// striking: the first DG.strike.ticks ticks after a dash
fn striking(dash_cd: u32) -> bool {
    dash_cd > POWER_DASH_COOLDOWN - STRIKE_TICKS
}

/// a room of the layout: its floor (inclusive tiles), where a fallen player comes back, its door cells, its foes
#[derive(Clone, Debug)]
pub struct DgRoom {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    start: (f64, f64),
    exit: Vec<(i64, i64)>,
    foes: Vec<(usize, f64, f64)>,
}
/// the side-view arena: which button-wall rows are solid in each phase, the floor, the lava
#[derive(Clone, Debug)]
pub struct Arena {
    solid: Vec<(i32, [bool; 3])>,
    floor_y: f64,
    lava: (f64, f64),
}
#[derive(Clone, Debug, Default)]
pub struct Layout {
    rooms: Vec<DgRoom>,
    arena: Option<Arena>,
}
fn rm(x0: f64, y0: f64, x1: f64, y1: f64, start: (f64, f64), exit: &[(i64, i64)], foes: &[(usize, f64, f64)]) -> DgRoom {
    DgRoom { x0, y0, x1, y1, start, exit: exit.to_vec(), foes: foes.to_vec() }
}
/// LAYOUTS: the built-in maps' own
fn layout_of(id: &str) -> Option<Layout> {
    match id {
        "mini-dungeon" => Some(Layout {
            rooms: vec![
                rm(1.0, 29.0, 13.0, 42.0, (4.5, 35.5), &[(14, 35), (14, 36)], &[(GRUB, 9.5, 32.5), (GRUB, 10.5, 39.5), (GRUB, 11.5, 36.0)]),
                rm(15.0, 29.0, 29.0, 42.0, (16.5, 35.5), &[(22, 28), (23, 28)], &[(GRUB, 23.5, 31.5), (GRUB, 27.5, 34.5), (GRUB, 26.5, 40.5), (GRUB, 21.5, 36.5), (SPITTER, 27.5, 30.5)]),
                rm(15.0, 12.0, 29.0, 27.0, (22.5, 26.5), &[(30, 19), (30, 20)], &[(BRUTE, 22.5, 14.5), (GRUB, 17.5, 20.5), (GRUB, 27.5, 20.5), (SPITTER, 16.5, 13.5), (SPITTER, 28.5, 13.5)]),
                rm(31.0, 12.0, 45.0, 27.0, (32.5, 19.5), &[(38, 28), (39, 28)], &[(NEST, 33.8, 13.8), (NEST, 43.2, 25.8), (SPITTER, 43.5, 13.5), (SPITTER, 38.5, 20.0), (GRUB, 33.5, 25.5)]),
                rm(31.0, 29.0, 45.0, 42.0, (38.5, 30.5), &[(46, 35), (46, 36)], &[(BRUTE, 34.5, 36.5), (BRUTE, 43.5, 39.5), (SPITTER, 44.0, 30.5), (SPITTER, 32.5, 41.5), (GRUB, 38.5, 35.5), (GRUB, 40.5, 40.5)]),
                rm(47.0, 29.0, 62.0, 42.0, (48.5, 35.5), &[(54, 28), (55, 28)], &[(NEST, 60.8, 40.8), (BRUTE, 55.5, 35.5), (SPITTER, 61.5, 30.5), (SPITTER, 49.5, 41.5), (GRUB, 52.5, 31.5), (GRUB, 58.5, 37.5), (GRUB, 54.5, 40.5)]),
                rm(47.0, 1.0, 62.0, 27.0, (54.5, 26.5), &[], &[(WARDEN, 54.5, 9.5)]),
            ],
            arena: None,
        }),
        "mini-bossfight" => Some(Layout {
            rooms: vec![rm(1.0, 1.0, 44.0, 21.0, (4.5, 21.4), &[], &[(STONEBACK, 35.5, 20.4)])],
            arena: Some(Arena { solid: vec![(14, [true, false, true]), (11, [false, true, true]), (18, [false, false, true])], floor_y: 22.0, lava: (22.2, 20.1) }),
        }),
        _ => None,
    }
}

/// a foe (DgFoe and the server's own fields)
#[derive(Clone, Debug)]
struct Foe {
    id: u8,
    k: usize,
    hp: f64,
    mx: f64,
    s: u8,
    s0: u32,
    su: u32,
    dx: Option<f64>,
    dy: Option<f64>,
    a: Option<&'static str>,
    h: i32,
    sh: i32,
    home: usize,
    keys: u32,
    next: u32,
    stag: u32,
    side: f64,
    kids: Option<Vec<u8>>,
    left: Option<f64>,
    /// (destroyed: a boss's fall takes every foe with it while a strike's copy of the list goes on)
    gone: bool,
    /// its place in the world's body list (Player.born's count: the newest body first)
    born: i64,
    /// its floor on a multi-layer map (createBall's BallPower.layer: the ground's, then up and down stairs as any ball
    /// with powers, physics.ts stairsAfter: custom-layer-dungeon)
    fl: u8,
}
/// a hero (DgHero and the server's own)
#[derive(Clone, Debug)]
struct Hero {
    hp: f64,
    mx: f64,
    lv: f64,
    xp: f64,
    nx: f64,
    g: f64,
    k: f64,
    d: f64,
    dmg: f64,
    spd: f64,
    sh: f64,
    inv: u32,
    cd: u32,
    struck: Vec<u8>,
    bolt_next: u32,
    stomp_next: u32,
}
fn xp_for(lv: f64) -> f64 {
    20.0 + 15.0 * (lv - 1.0)
}
#[derive(Clone, Debug)]
struct Shot {
    n: u32,
    x: f64,
    y: f64,
    dx: f64,
    dy: f64,
    at: u32,
    sp: f64,
    max: f64,
    by: u8,
}
impl Shot {
    /// shotAt: where it is on a tick, and whether it's spent
    fn at_tick(&self, tick: u32) -> (f64, f64, bool) {
        let n = tick.saturating_sub(self.at);
        let d = self.max.min((n as f64 * self.sp) / 60.0);
        let life = if self.by != 0 { BOLT_LIFE } else { 6 * 60 };
        (self.x + self.dx * d, self.y + self.dy * d, d >= self.max || n >= life)
    }
    fn json(&self) -> Value {
        json!({ "n": self.n, "x": jn(self.x), "y": jn(self.y), "dx": jn(self.dx), "dy": jn(self.dy), "at": self.at, "sp": jn(self.sp), "max": jn(self.max), "by": self.by })
    }
}
#[derive(Clone, Debug)]
struct Loot {
    n: u32,
    k: &'static str,
    x: f64,
    y: f64,
    v: Option<f64>,
    at: u32,
}
#[derive(Clone, Debug)]
struct Wave {
    n: u32,
    x: f64,
    y: f64,
    dir: f64,
    at: u32,
    sp: f64,
    max: f64,
}
impl Wave {
    fn at_tick(&self, tick: u32) -> (f64, bool) {
        let d = (tick.saturating_sub(self.at) as f64 * self.sp) / 60.0;
        (d.min(self.max), d >= self.max)
    }
}
#[derive(Clone, Debug)]
struct Rock {
    n: u32,
    x: f64,
    y0: f64,
    y1: f64,
    at: u32,
}
impl Rock {
    /// rockAt: (y, falling, done)
    fn at_tick(&self, tick: u32) -> (f64, bool, bool) {
        if tick < self.at {
            return (self.y0, false, false);
        }
        let t = (tick - self.at) as f64 * crate::sim::DT;
        let y = self.y0 + 0.5 * ROCK_G * t * t;
        (y.min(self.y1), y < self.y1, y >= self.y1)
    }
}
#[derive(Clone, Debug)]
struct Lava {
    y0: f64,
    y1: f64,
    at: u32,
    dur: u32,
}
fn lava_top(l: Option<&Lava>, tick: u32) -> f64 {
    let Some(l) = l else { return f64::INFINITY };
    if tick <= l.at {
        return l.y0;
    }
    let k = f64::min(1.0, (tick - l.at) as f64 / l.dur as f64);
    l.y0 + (l.y1 - l.y0) * k
}
#[derive(Clone, Debug)]
struct End {
    won: bool,
    ticks: u32,
    kills: f64,
    gold: f64,
    deaths: f64,
    room: usize,
}

/// the game's own state
#[derive(Clone, Debug, Default)]
pub struct Dungeon {
    lay: Option<Layout>,
    foes: Vec<Foe>,
    heroes: Vec<(u8, Hero)>,
    shots: Vec<Shot>,
    loot: Vec<Loot>,
    waves: Vec<Wave>,
    rocks: Vec<Rock>,
    wave_hit: Vec<(u32, Vec<u8>)>,
    rock_hit: Vec<(u32, Vec<u8>)>,
    lava: Option<Lava>,
    cur: usize,
    cleared: Vec<bool>,
    lives: i64,
    all_down: bool,
    t0: u32,
    n: u32,
    phase: usize,
    boss_id: u8,
    end_info: Option<End>,
    wants: Vec<(u8, (f64, f64), crate::ticknum::Num)>,
    changed: bool,
    last_sync: u32,
    field: Option<Vec<i16>>,
    field_at: i64,
    bwall_at: HashMap<i64, Vec<usize>>,
    spike_at: Vec<i64>,
    /// (bots) each bot's next bolt, never cleared (Dungeon.botNext)
    bot_next: Vec<(u8, u32)>,
}

/// shotReach's rayCast callback: fixtures in CAT_WALL (the walls, doors and button walls, the movers, a gravity map's
/// crumbling floor), sensors passed through, clipping at each; the nearest fraction times the length
struct WallRay {
    sim: *const Sim,
    best: f64,
    len: f64,
}
impl crate::tb2::Hooks for WallRay {
    fn presolve(&mut self, _w: i32, _a: i32, _b: i32) -> i32 {
        crate::tb2::PS_ENABLE
    }
    fn precont(&mut self, _w: i32, _a: i32, _b: i32, _px: f32, _py: f32, _nx: f32, _ny: f32) -> bool {
        true
    }
    fn ray(&mut self, s: i32, _px: f32, _py: f32, _nx: f32, _ny: f32, fr: f32) -> f32 {
        let sim = unsafe { &*self.sim };
        // (sim.rs cat_wall: one-way walls, loops, rails, kickers and a Sitter's box too; rust-minimaps)
        let wall = sim.cat_wall(s);
        if !wall {
            return -1.0;
        }
        self.best = self.best.min(fr as f64 * self.len);
        fr
    }
    fn query(&mut self, _s: i32) -> bool {
        true
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn dg(&self) -> &Dungeon {
        match &self.mini.as_ref().unwrap().game {
            Game::Dungeon(d) => d,
            _ => unreachable!(),
        }
    }
    fn dg_mut(&mut self) -> &mut Dungeon {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Dungeon(d) => d,
            _ => unreachable!(),
        }
    }
    /// this room plays Dungeon or Boss fight
    pub(crate) fn dg_on(&self) -> bool {
        matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Dungeon(_)))
    }
    /// (tb-rooms brain-play-ref, playref_lv.rs: scripts/lib/lavaPlay.ts's reads) Stoneback's health and most, the party's
    /// lives, the lava's top now (lavaTop: infinity with no lava) and the arena lava's final line (LAYOUTS arena.lava.y1);
    /// None off a side-view arena
    pub fn dg_lava_probe(&self) -> Option<(Option<(f64, f64)>, i64, f64, f64)> {
        if !self.dg_on() {
            return None;
        }
        let d = self.dg();
        let y1 = d.lay.as_ref()?.arena.as_ref()?.lava.1;
        let b = d.foes.iter().filter(|f| !f.gone).find(|f| f.k == STONEBACK).map(|f| (f.hp, f.mx));
        Some((b, d.lives, lava_top(d.lava.as_ref(), self.tick), y1))
    }
    /// (brain-play-ref: lavaPlay.ts force's two writes) the party's lives, and Stoneback's health when given
    pub fn dg_lava_force(&mut self, hp: Option<f64>, lives: i64) {
        let d = self.dg_mut();
        d.lives = lives;
        if let (Some(hp), Some(b)) = (hp, d.foes.iter_mut().filter(|f| !f.gone).find(|f| f.k == STONEBACK)) {
            b.hp = hp;
        }
    }
    /// ModeRules.noAfk: nobody is moved for idling
    pub(crate) fn dg_no_afk(&self) -> bool {
        self.dg_on()
    }
    /// ModeRules.ownHazards: spikes and saws are the game's (they hurt and push you off)
    pub(crate) fn dg_own_hazards(&self) -> bool {
        self.dg_on()
    }
    fn dg_gravity(&self) -> bool {
        self.grav.is_some()
    }
    fn dg_lay(&self) -> &Layout {
        self.dg().lay.as_ref().unwrap()
    }
    /// shotReach: how far a shot from (x, y) along (dx, dy) goes before a wall, its radius off it
    fn dg_reach(&mut self, x: f64, y: f64, dx: f64, dy: f64, r: f64, len: f64) -> f64 {
        let (x1, y1) = (x + dx * len, y + dy * len);
        let mut ray = WallRay { sim: &self.sim, best: len, len };
        let me: *mut WallRay = &mut ray;
        crate::tb2::set_hooks(me as *mut dyn crate::tb2::Hooks);
        unsafe { crate::tb2::tb_world_raycast(self.sim.w, x as f32, y as f32, (x1 - x) as f32, (y1 - y) as f32, -1, -1) };
        let reach = unsafe { std::ptr::read_volatile(&(*me).best) };
        let sim: *mut Sim = &mut self.sim;
        crate::tb2::set_hooks(sim as *mut dyn crate::tb2::Hooks);
        crate::tb2::rethrow();
        (reach - r - 0.02).max(0.0)
    }
    fn dg_foe_pos(&self, f: &Foe) -> (f64, f64) {
        let b = self.sim.body(f.h);
        (b.px, b.py)
    }
    fn dg_hero(&self, id: u8) -> Option<&Hero> {
        self.dg().heroes.iter().find(|x| x.0 == id).map(|x| &x.1)
    }
    fn dg_hero_mut(&mut self, id: u8) -> Option<&mut Hero> {
        self.dg_mut().heroes.iter_mut().find(|x| x.0 == id).map(|x| &mut x.1)
    }

    /// the constructor's part: the layout (the map's own, else the fallback) and the button walls and spikes by cell
    fn dg_init(&mut self) {
        if self.dg().lay.is_some() {
            return;
        }
        let lay = layout_of(self.map_def["id"].as_str().unwrap_or("")).unwrap_or_else(|| self.dg_fallback());
        let w = self.w as i64;
        let mut bw: HashMap<i64, Vec<usize>> = HashMap::new();
        let mut sp = vec![];
        for (i, f) in self.feats.iter().enumerate() {
            let k = f.y as i64 * w + f.x as i64;
            if f.kind == FeatKind::Bwall {
                bw.entry(k).or_default().push(i);
            }
            if f.kind == FeatKind::Spike {
                sp.push(k);
            }
        }
        let d = self.dg_mut();
        d.lay = Some(lay);
        d.bwall_at = bw;
        d.spike_at = sp;
        d.field_at = -99;
        d.n = 1;
        d.lives = LIVES;
    }
    /// fallback(): one room, the whole map, a few foes on open floor
    fn dg_fallback(&self) -> Layout {
        let open = self.mini_open_floor();
        let sp = self.spawns.get(1).and_then(|s| s.first()).or_else(|| self.spawns.get(2).and_then(|s| s.first()));
        let start = match sp {
            Some(&(x, y, _)) => (x, y),
            None => (self.w as f64 / 2.0, self.h as f64 / 2.0),
        };
        let far: Vec<(f64, f64)> = open.into_iter().filter(|o| js_hypot(o.0 - start.0, o.1 - start.1) > 8.0).collect();
        let kinds = [GRUB, GRUB, SPITTER, BRUTE, GRUB, SPITTER];
        let foes = kinds.iter().enumerate().map(|(i, &k)| {
            let at = far.get((((i as f64 + 0.5) / kinds.len() as f64) * far.len() as f64).floor() as usize).copied().unwrap_or((start.0 + 4.0, start.1));
            (k, at.0, at.1)
        }).collect();
        Layout { rooms: vec![DgRoom { x0: 0.0, y0: 0.0, x1: (self.w - 1) as f64, y1: (self.h - 1) as f64, start, exit: vec![], foes }], arena: None }
    }

    /// setup(): the run starts over
    pub(crate) fn dg_setup(&mut self) {
        self.dg_init();
        let foes = std::mem::take(&mut self.dg_mut().foes);
        for f in foes {
            if !f.gone {
                self.sim.destroy_ball(f.h, f.sh);
            }
        }
        let rooms = self.dg_lay().rooms.len();
        {
            let d = self.dg_mut();
            d.shots.clear();
            d.loot.clear();
            d.waves.clear();
            d.rocks.clear();
            d.wave_hit.clear();
            d.rock_hit.clear();
            d.lava = None;
            d.cur = 0;
            d.cleared = vec![false; rooms];
            d.lives = LIVES;
            d.all_down = false;
            d.phase = 0;
            d.boss_id = 0;
            d.end_info = None;
            d.wants.clear();
            d.heroes.clear();
        }
        for k in self.mini_playing() {
            let id = self.players[k].id;
            self.dg_hero_for(id);
        }
        // (every door shut, the arena's platforms as the fight starts)
        for i in 0..self.feats.len() {
            if self.feats[i].kind == FeatKind::Bwall {
                let s = self.dg_wall_solid(self.feats[i].y, self.feats[i].shut_first, 0);
                self.set_feat(i, s as u32, 0);
            }
        }
        self.dg_sync(true);
    }
    fn dg_wall_solid(&self, row: i32, first: bool, phase: usize) -> bool {
        match self.dg_lay().arena.as_ref().and_then(|a| a.solid.iter().find(|s| s.0 == row)) {
            Some(s) => s.1[phase],
            None => first,
        }
    }
    /// begin(): no clock; the first room wakes
    pub(crate) fn dg_begin(&mut self) {
        self.phase_ends = 0;
        let t = self.tick;
        self.dg_mut().t0 = t;
        self.dg_enter(0);
        self.dg_sync(true);
    }
    fn dg_hero_for(&mut self, id: u8) {
        if self.dg_hero(id).is_some() {
            return;
        }
        let h = Hero { hp: HERO_HP, mx: HERO_HP, lv: 1.0, xp: 0.0, nx: xp_for(1.0), g: 0.0, k: 0.0, d: 0.0, dmg: HERO_DMG, spd: 0.0, sh: 0.0, inv: 0, cd: 0, struck: vec![], bolt_next: 0, stomp_next: 0 };
        self.dg_mut().heroes.push((id, h));
    }
    /// joined(p)
    pub(crate) fn dg_joined(&mut self, id: u8) {
        self.dg_hero_for(id);
        self.dg_mut().changed = true;
    }
    /// left(p): base.ts left forgets the points, then the hero goes
    pub(crate) fn dg_left(&mut self, id: u8) {
        let d = self.dg_mut();
        d.heroes.retain(|x| x.0 != id);
        d.changed = true;
    }
    /// the party walks into room i: its foes wake up
    fn dg_enter(&mut self, i: usize) {
        self.dg_mut().cur = i;
        let r = self.dg_lay().rooms[i].clone();
        let scale = self.mini_playing().len().max(1);
        for &(k, x, y) in &r.foes {
            self.dg_spawn_foe(k, x, y, i, scale);
        }
        let first = r.foes.first().map_or(GRUB, |f| f.0);
        if FOES[first].boss {
            let text = format!("{} wakes up.", FOES[first].name);
            self.system(&text, None);
        } else if i > 0 {
            let text = format!("Room {} of {}.", i + 1, self.dg_lay().rooms.len());
            self.system(&text, None);
        }
        self.dg_mut().changed = true;
    }
    /// spawnFoe: the lowest free id, a ball made as createBall makes one and fitted to its kind (fitFoe)
    fn dg_spawn_foe(&mut self, k: usize, x: f64, y: f64, home: usize, players: usize) -> Option<u8> {
        let mut id = 0u8;
        for i in FOE_ID0..FOE_ID0 + FOE_IDS {
            if !self.dg().foes.iter().any(|f| f.id == i) && self.idx(i).is_none() {
                id = i;
                break;
            }
        }
        if id == 0 {
            return None;
        }
        let d = &FOES[k];
        let hp = if d.boss { js_round(d.hp * (0.6 + 0.4 * (players.min(4) as f64))) } else { d.hp };
        let (h, sh) = self.dg_make_body(id, x, y, k);
        let t = self.tick;
        let next = t + 60 + (self.random() * 60.0).floor() as u32;
        let side = if self.random() < 0.5 { 1.0 } else { -1.0 };
        let born = self.next.born;
        self.next.born += 1;
        let mut f = Foe { id, k, hp, mx: hp, s: FS_MOVE, s0: t, su: 0, dx: None, dy: None, a: None, h, sh, home, keys: 0, next, stag: 0, side, kids: None, left: None, gone: false, born, fl: 0 };
        if d.boss {
            self.dg_mut().boss_id = id;
            f.next = t + 90;
        }
        let dg = self.dg_mut();
        dg.foes.push(f);
        dg.changed = true;
        Some(id)
    }
    /// physics.ts createBall (as room.rs create_ball, the map's drag), then shared fitFoe: the fixture swapped for the
    /// kind's size and weight
    fn dg_make_body(&mut self, id: u8, x: f64, y: f64, k: usize) -> (i32, i32) {
        let ph = &self.phys;
        let (d, ad, r, f, rest) = (ph.damping, ph.angular_damping, self.ball_radius, ph.ball_friction, ph.wall_restitution);
        let d = self.grav.as_ref().map_or(d, |g| g.damping);
        let mass = std::f64::consts::PI * r * r;
        let inertia = mass * (0.5 * r * r + 0.0);
        let (h, old) = unsafe {
            let h = crate::tb2::tb_body_create(self.sim.w, 2, x as f32, y as f32, 0.0, d as f32, ad as f32, 1.0, 0);
            crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
            crate::tb2::tb_def(1.0, f as f32, rest as f32, 2, 65535, 0, 18);
            let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, r as f32);
            crate::tb2::tb_shape_set_fast(sh, 1);
            crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
            (h, sh)
        };
        self.sim.add_ball(h, old, id, x, y, d, f, rest, r);
        // (fitFoe: destroyFixture, then the kind's circle with the same filter)
        let fd = &FOES[k];
        let (fr, dens) = (fd.r, fd.dens);
        self.sim.contacts.retain(|_, c| c.sa != old && c.sb != old);
        self.sim.shapes[old as usize] = None;
        let mass = dens * std::f64::consts::PI * fr * fr;
        let inertia = mass * (0.5 * fr * fr + 0.0);
        let sh = unsafe {
            unsafe { crate::tb2::destroy_shape(self.sim.w, old, 0) };
            crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
            crate::tb2::tb_def(dens as f32, PHYS_BALL_FRICTION as f32, PHYS_WALL_RESTITUTION as f32, 2, 65535, 0, 18);
            let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, fr as f32);
            crate::tb2::tb_shape_set_fast(sh, 1);
            crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
            sh
        };
        self.sim.shapes.grow_to(sh as usize + 1);
        self.sim.shapes[sh as usize] = Some(crate::sim::ShapeInfo { body: h, kind: Kind::Ball, ball_id: id, friction: PHYS_BALL_FRICTION, restitution: PHYS_WALL_RESTITUTION, sensor: false, fast: true, round: true, circle: true, edge: None, radius: fr, poly: None });
        (h, sh)
    }

    /// sync(): the data, at most every 3 ticks unless now
    fn dg_sync(&mut self, now: bool) {
        let t = self.tick;
        {
            let d = self.dg();
            if !now && !d.changed {
                return;
            }
            if !now && t - d.last_sync < 3 {
                return;
            }
        }
        let gravity = self.dg_gravity();
        let _ = gravity;
        let d = self.dg_mut();
        d.changed = false;
        d.last_sync = t;
        let d = self.dg();
        let mut heroes = serde_json::Map::new();
        let mut ids: Vec<&(u8, Hero)> = d.heroes.iter().collect();
        ids.sort_by_key(|x| x.0);
        for (id, h) in ids {
            heroes.insert(id.to_string(), json!({ "hp": jn(js_round(h.hp).max(0.0)), "mx": jn(h.mx), "lv": jn(h.lv), "xp": jn(h.xp), "nx": jn(h.nx), "g": jn(h.g), "k": jn(h.k), "d": jn(h.d), "dmg": jn(h.dmg), "spd": jn(h.spd), "sh": jn(js_round(h.sh)), "inv": h.inv }));
        }
        let foes: Vec<Value> = d.foes.iter().map(|f| {
            let mut v = json!({ "id": f.id, "k": FOES[f.k].k, "hp": jn(js_round(f.hp).max(0.0)), "mx": jn(f.mx), "s": f.s, "s0": f.s0, "su": f.su });
            if let Some(dx) = f.dx {
                v["dx"] = jn(r2(dx));
                v["dy"] = jn(r2(f.dy.unwrap_or(0.0)));
            }
            if let Some(a) = f.a {
                v["a"] = json!(a);
            }
            v
        }).collect();
        let mut data = json!({
            "room": d.cur,
            "rooms": d.lay.as_ref().unwrap().rooms.len(),
            "lives": d.lives,
            "t0": d.t0,
            "foes": foes,
            "heroes": Value::Object(heroes),
            "shots": d.shots.iter().map(|s| s.json()).collect::<Vec<Value>>(),
            "loot": d.loot.iter().map(|l| { let mut v = json!({ "n": l.n, "k": l.k, "x": jn(l.x), "y": jn(l.y), "at": l.at }); if let Some(x) = l.v { v["v"] = jn(x); } v }).collect::<Vec<Value>>(),
            "waves": d.waves.iter().map(|w| json!({ "n": w.n, "x": jn(w.x), "y": jn(w.y), "dir": jn(w.dir), "at": w.at, "sp": jn(w.sp), "max": jn(w.max) })).collect::<Vec<Value>>(),
            "rocks": d.rocks.iter().map(|r| json!({ "n": r.n, "x": jn(r.x), "y0": jn(r.y0), "y1": jn(r.y1), "at": r.at })).collect::<Vec<Value>>(),
        });
        if let Some(b) = d.foes.iter().find(|f| f.id == d.boss_id) {
            data["boss"] = json!({ "id": b.id, "name": FOES[b.k].name, "hp": jn(js_round(b.hp).max(0.0)), "mx": jn(b.mx), "ph": d.phase, "stun": b.s == FS_STUN });
        }
        if let Some(l) = &d.lava {
            data["lava"] = json!({ "y0": jn(l.y0), "y1": jn(l.y1), "at": l.at, "dur": l.dur });
        }
        if let Some(e) = &d.end_info {
            data["end"] = json!({ "won": e.won, "ticks": e.ticks, "kills": jn(e.kills), "gold": jn(e.gold), "deaths": jn(e.deaths), "room": e.room });
        }
        let pts: Vec<(u8, i64)> = d.heroes.iter().map(|(id, h)| (*id, h.g as i64)).collect();
        let m = self.mini.as_mut().unwrap();
        m.data = Some(data);
        for (id, g) in pts {
            m.set_pts(id, g);
        }
    }

    /// the foes in the snapshot, after the egg (the mode's snaps): id, place, speed, spin, keys
    pub(crate) fn dg_snaps(&self) -> Vec<(u8, f64, f64, f64, f64, f64, u8)> {
        if !self.dg_on() {
            return vec![];
        }
        self.dg().foes.iter().filter(|f| !f.gone).map(|f| {
            let b = self.sim.body(f.h);
            (f.id, b.px, b.py, b.vx, b.vy, b.w, (f.keys & 31) as u8)
        }).collect()
    }

    /// the foes' floors for the pre-solve (layers.rs floors_sync): (body, floor)
    pub(crate) fn dg_floors(&self) -> Vec<(i32, u8)> {
        if !self.dg_on() || self.layers.is_none() {
            return vec![];
        }
        self.dg().foes.iter().filter(|f| !f.gone).map(|f| (f.h, f.fl)).collect()
    }
    /// the foes' bodies and floors for the pushes and the pieces (physics.ts pushes and piecesBefore take every body with
    /// a power: a foe's ball has one, createBall): (body, floor)
    pub(crate) fn dg_foe_floors(&self) -> Vec<(i32, u8)> {
        self.dg().foes.iter().filter(|f| !f.gone && self.sim.bodies[f.h as usize].active).map(|f| (f.h, f.fl)).collect()
    }
    /// stairsBefore for the foes: each active foe's place (foe index, x, y); none in the air (no ground under a foe)
    pub(crate) fn dg_stairs_pre(&self) -> Vec<(usize, f64, f64)> {
        if !self.dg_on() {
            return vec![];
        }
        self.dg().foes.iter().enumerate().filter(|(_, f)| !f.gone && self.sim.bodies[f.h as usize].active).map(|(i, f)| (i, self.sim.body(f.h).px, self.sim.body(f.h).py)).collect()
    }
    /// stairsAfter for the foes: up or down a floor across a stair, its radius the kind's (fitFoe)
    pub(crate) fn dg_stairs_after(&mut self, pre: &[(usize, f64, f64)]) {
        for &(i, x0, y0) in pre {
            let Some(f) = self.dg().foes.get(i) else { continue };
            if f.gone {
                continue;
            }
            let (h, fl, r) = (f.h, f.fl, FOES[f.k].r);
            let (x1, y1) = (self.sim.body(h).px, self.sim.body(h).py);
            let to = self.stair_cross(x0, y0, x1, y1, fl, r);
            if to != fl {
                self.dg_mut().foes[i].fl = to;
            }
        }
    }

    /// the foes' bodies, for the world's ball list (gravmovers.rs): (born, body, radius)
    pub(crate) fn dg_bodies(&self) -> Vec<(i64, i32, f64)> {
        if !self.dg_on() {
            return vec![];
        }
        self.dg().foes.iter().filter(|f| !f.gone && self.sim.bodies[f.h as usize].active).map(|f| (f.born, f.h, FOES[f.k].r)).collect()
    }
    /// the foes as arrows meet them (abilities.ts abilityArrows takes every ball body, team 0): (born, body, id,
    /// radius, x, y, floor); never in the air, never in a cannon or frozen (freezeAround spares team 0)
    pub(crate) fn dg_arrow_foes(&self) -> Vec<(i64, i32, u8, f64, f64, f64, u8)> {
        if !self.dg_on() {
            return vec![];
        }
        self.dg().foes.iter().filter(|f| !f.gone && self.sim.bodies[f.h as usize].active).map(|f| { let b = self.sim.body(f.h); (f.born, f.h, f.id, FOES[f.k].r, b.px, b.py, f.fl) }).collect()
    }
    /// heldTick: the game over, every foe holds still too (every dynamic body)
    pub(crate) fn dg_still(&mut self) {
        if !self.dg_on() {
            return;
        }
        for h in self.dg().foes.iter().filter(|f| !f.gone).map(|f| f.h).collect::<Vec<i32>>() {
            self.sim.set_velocity(h, 0.0, 0.0);
            self.sim.set_angular_velocity(h, 0.0);
        }
    }
    /// spawnAt(p): the room's start, the first clear spot beside it
    pub(crate) fn dg_spawn_at(&self, i: usize) -> Option<(f64, f64)> {
        if !self.dg_on() || !self.mini.as_ref().unwrap().on {
            return None;
        }
        let lay = self.dg_lay();
        let (sx, sy) = lay.rooms.get(self.dg().cur).map_or(lay.rooms[0].start, |r| r.start);
        let g = self.dg_gravity();
        const OFFS: [(f64, f64); 11] = [(0.0, 0.0), (1.0, 0.0), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0), (1.0, 1.0), (-1.0, 1.0), (1.0, -1.0), (-1.0, -1.0), (2.0, 0.0), (-2.0, 0.0)];
        for (ox, oy) in OFFS {
            let x = sx + ox * if g { 1.1 } else { 0.95 };
            let y = sy + if g { 0.0 } else { oy * 0.95 };
            if self.spawn_clear(i, x, y, true, 0.475) {
                return Some((x, y));
            }
        }
        Some((sx, sy))
    }
    /// speedScale(p): speed ups
    pub(crate) fn dg_speed_scale(&self, i: usize) -> Option<f64> {
        self.dg_hero(self.players[i].id).map(|h| 1.0 + LOOT_SPD * h.spd)
    }
    /// onPop(p, cause): health to nothing and a death, while the run counts
    pub(crate) fn dg_on_pop(&mut self, id: u8, cause: &str) {
        if cause == "leave" {
            return;
        }
        let on = self.mini.as_ref().unwrap().on && self.mini_counting();
        if let Some(h) = self.dg_hero_mut(id).filter(|_| on) {
            h.hp = 0.0;
            h.d += 1.0;
            self.dg_mut().changed = true;
        }
    }
    /// message(): a bolt toward (Number(x), Number(y)), on the sender's input tick Number(seq) || 0
    pub(crate) fn dg_message(&mut self, id: u8, msg: &Value) {
        if !self.dg_on() {
            return;
        }
        let n = |k: &str| msg.get(k).map_or(f64::NAN, super::msgs::js_number_of);
        let Some(d) = super::egg::unit(n("x"), n("y")) else { return };
        let seq = n("seq");
        let seq = crate::ticknum::Num::from_json_seq(seq);
        let w = &mut self.dg_mut().wants;
        match w.iter_mut().find(|w| w.0 == id) {
            Some(x) => {
                x.1 = d;
                x.2 = seq;
            }
            None => w.push((id, d, seq)),
        }
    }
    fn dg_fire_bolt(&mut self, k: usize, d: (f64, f64)) {
        let id = self.players[k].id;
        let t = self.tick;
        let Some(h) = self.dg_hero(id) else { return };
        if !self.players[k].alive || self.players[k].h < 0 || t < h.bolt_next {
            return;
        }
        self.dg_hero_mut(id).unwrap().bolt_next = t + BOLT_REST;
        let (qx, qy) = self.mini_pos(k);
        let r = self.radius_of(k);
        let room = self.dg_reach(qx, qy, d.0, d.1, BOLT_RADIUS, 2.0);
        let off = (r + 0.25).min(room);
        let (x, y) = (qx + d.0 * off, qy + d.1 * off);
        let max = r2(self.dg_reach(x, y, d.0, d.1, BOLT_RADIUS, 40.0));
        let dg = self.dg_mut();
        let n = dg.n;
        dg.n += 1;
        dg.shots.push(Shot { n, x: r2(x), y: r2(y), dx: d.0, dy: d.1, at: t, sp: BOLT_SPEED, max, by: id });
        dg.changed = true;
    }

    /// beforeStep(): the bolts asked for (each on its input tick), the flow field every 6 ticks, each foe's keys and
    /// its input
    pub(crate) fn dg_before_step(&mut self) {
        if !self.dg_on() {
            return;
        }
        if !self.mini.as_ref().unwrap().on || !self.mini_counting() {
            return;
        }
        for (id, d, seq) in self.dg().wants.clone() {
            let pi = self.idx(id);
            if pi.is_some() {
                if crate::ticknum::throw_waits(seq, self.egg_ack_of(id), crate::ticknum::rate(self)) {
                    continue;
                }
            }
            self.dg_mut().wants.retain(|w| w.0 != id);
            if let Some(k) = pi {
                self.dg_fire_bolt(k, d);
            }
        }
        if self.tick as i64 - self.dg().field_at >= 6 {
            self.dg_build_field();
        }
        // (the list as it grows: a foe made by another's think this tick thinks too)
        let mut n = 0;
        while n < self.dg().foes.len() {
            let keys = if self.tick < self.dg().foes[n].stag { 0 } else { self.dg_think(n) };
            self.dg_mut().foes[n].keys = keys;
            let f = self.dg().foes[n].clone();
            let scale = self.dg_foe_speed(&f);
            self.dg_foe_input(&f, keys, scale);
            n += 1;
        }
    }
    /// foeSpeed: a foe's top speed share on this tick
    fn dg_foe_speed(&self, f: &Foe) -> f64 {
        let t = self.tick;
        if f.s == FS_CHARGE && t >= f.s0 && t < f.su {
            return match f.k {
                BRUTE => CHARGE_BRUTE,
                WARDEN => CHARGE_WARDEN,
                STONEBACK => CHARGE_STONEBACK,
                _ => 1.0,
            };
        }
        let s = FOES[f.k].speed;
        if s == 0.0 { 0.001 } else { s }
    }
    /// applyInput for a foe's ball: no floor, no powers; the room's acceleration, top speed (times its share) and drag
    fn dg_foe_input(&mut self, f: &Foe, keys: u32, scale: f64) {
        if self.dg_gravity() {
            return self.dg_foe_input_grav(f, keys, scale);
        }
        let (accel, max, damping) = (self.accel, self.max_speed * scale, self.damping);
        let ang = self.phys.angular_damping;
        sim::apply_input(&mut self.sim, f.h, keys, accel, max, damping, ang, 0.0, None, 0.0, false, FOES[f.k].r);
    }

    /// step(): the run's rules after the physics step
    pub(crate) fn dg_step(&mut self) {
        let t = self.tick;
        for k in self.mini_playing() {
            let id = self.players[k].id;
            self.dg_hero_for(id);
            if !self.players[k].alive || self.players[k].h < 0 {
                continue;
            }
            let h = self.dg_hero_mut(id).unwrap();
            if h.hp <= 0.0 {
                h.hp = h.mx;
                h.inv = t + 90;
                self.dg_mut().changed = true;
            }
            if !(self.players[k].pu[PU_DASH] > t + 60 * 60) {
                self.give_powerup_for(k, PU_DASH, Some(20 * 60 * 60));
            }
        }
        self.dg_strikes();
        self.dg_stomps();
        self.dg_hazards();
        self.dg_move_shots();
        self.dg_move_waves();
        self.dg_move_rocks();
        self.dg_contacts();
        self.dg_lava_burn();
        self.dg_pickups();
        self.dg_bot_bolts();
        for k in self.mini_playing() {
            if !self.players[k].alive || self.players[k].h < 0 {
                continue;
            }
            let (id, cd) = (self.players[k].id, self.players[k].dash_cd);
            if let Some(h) = self.dg_hero_mut(id) {
                h.cd = cd;
            }
            self.players[k].dash = POWER_DASH_CHARGES;
        }
        if t % 10 == 0 {
            self.dg_progress();
        }
        self.dg_sync(false);
    }

    /// rooms cleared, doors, the next room, everyone down
    fn dg_progress(&mut self) {
        if self.dg().end_info.is_some() {
            return;
        }
        let cur = self.dg().cur;
        let r = self.dg_lay().rooms[cur].clone();
        if !self.dg().cleared[cur] && !self.dg().foes.iter().any(|f| f.home == cur) {
            self.dg_mut().cleared[cur] = true;
            let w = self.w as i64;
            for &(x, y) in &r.exit {
                for i in self.dg().bwall_at.get(&(y * w + x)).cloned().unwrap_or_default() {
                    self.set_feat(i, 0, 0);
                }
            }
            if !r.exit.is_empty() {
                self.system("Room clear. The door is open.", None);
            }
            self.dg_mut().changed = true;
        }
        if let Some(next) = self.dg_lay().rooms.get(cur + 1).cloned() {
            if self.dg().cleared[cur] {
                let inside = self.mini_live().into_iter().any(|k| {
                    let (x, y) = self.mini_pos(k);
                    x >= next.x0 && x <= next.x1 + 1.0 && y >= next.y0 && y <= next.y1 + 1.0
                });
                if inside {
                    self.dg_enter(cur + 1);
                }
            }
        }
        let all = self.mini_playing();
        if !all.is_empty() && all.iter().all(|&k| !self.players[k].alive) {
            if !self.dg().all_down {
                let d = self.dg_mut();
                d.all_down = true;
                d.lives -= 1;
                d.changed = true;
                let lives = d.lives;
                if lives <= 0 {
                    self.dg_finish(false);
                } else {
                    let text = format!("Everyone's down. {} {} left.", lives, if lives == 1 { "life" } else { "lives" });
                    self.system(&text, None);
                }
            }
        } else {
            self.dg_mut().all_down = false;
        }
    }
    fn dg_finish(&mut self, won: bool) {
        let (mut kills, mut gold, mut deaths) = (0.0, 0.0, 0.0);
        for (_, h) in &self.dg().heroes {
            kills += h.k;
            gold += h.g;
            deaths += h.d;
        }
        let t = self.tick;
        let d = self.dg_mut();
        d.end_info = Some(End { won, ticks: t - d.t0, kills, gold, deaths, room: d.cur + 1 });
        self.system(if won { "Victory. The dungeon is yours." } else { "Out of lives. The run is over." }, None);
        self.dg_sync(true);
        self.mini_end();
    }
    /// timeUp(): the run ends lost, if it hasn't ended
    pub(crate) fn dg_time_up(&mut self) {
        if self.dg().end_info.is_none() {
            self.dg_finish(false);
        }
    }

    /// hurt(p, n, safe, cause): nothing while safe or striking; the shield first; at 0 a pop
    fn dg_hurt(&mut self, k: usize, n: f64, safe: u32, cause: &'static str) {
        let id = self.players[k].id;
        if self.dg_hero(id).is_none() || !self.players[k].alive || self.players[k].h < 0 || self.dg().end_info.is_some() {
            return;
        }
        let t = self.tick;
        if t < self.dg_hero(id).unwrap().inv || striking(self.players[k].dash_cd) {
            return;
        }
        let h = self.dg_hero_mut(id).unwrap();
        let mut n = n;
        if h.sh > 0.0 {
            let a = h.sh.min(n);
            h.sh -= a;
            n -= a;
        }
        h.hp -= n;
        h.inv = t + safe;
        let dead = h.hp <= 0.0;
        if dead {
            h.hp = 0.0;
        }
        self.dg_mut().changed = true;
        if dead {
            self.pop(k, None, cause, None);
        }
    }
    /// spikes and saws: a push off it every tick you touch it (shared hazardAt, hazardKnock) and a share of your health
    fn dg_hazards(&mut self) {
        let t = self.tick;
        for k in self.mini_live() {
            if self.flying(k) {
                continue;
            }
            let h = self.players[k].h;
            let (x, y) = self.mini_pos(k);
            let r = self.radius_of(k);
            let l = self.floor_of(k);
            let Some((hx, hy, cause)) = self.dg_hazard_at(t, x, y, r, l) else { continue };
            let (vx, vy) = (self.sim.body(h).vx, self.sim.body(h).vy);
            let (nvx, nvy) = hazard_knock(vx, vy, x, y, hx, hy);
            self.sim.set_velocity(h, nvx, nvy);
            let id = self.players[k].id;
            if let Some(mx) = self.dg_hero(id).map(|h| h.mx) {
                self.dg_hurt(k, js_round(mx * HAZ_SHARE), HAZ_SAFE, cause);
            }
        }
    }
    /// hazardAt: the spike (not a hole) or saw a ball touches at tick t, and its centre
    fn dg_hazard_at(&self, t: u32, x: f64, y: f64, r: f64, l: u8) -> Option<(f64, f64, &'static str)> {
        let (w, hgt) = (self.w as i64, self.h as i64);
        // (layerView(map, l): the ball's own layer's cells on a multi-layer map, custom-layer-dungeon)
        let by_cell = self.layers.as_ref().and_then(|ly| ly.views.get(l as usize)).map_or(&self.by_cell, |v| &v.by_cell);
        for cy in (y - r - 1.0).floor() as i64..=(y + r + 1.0).floor() as i64 {
            for cx in (x - r - 1.0).floor() as i64..=(x + r + 1.0).floor() as i64 {
                if cx < 0 || cy < 0 || cx >= w || cy >= hgt {
                    continue;
                }
                for &i in by_cell.get((cy * w + cx) as usize).map_or(&[][..], |v| &v[..]) {
                    let f = &self.feats[i];
                    // (a spike, not a black hole)
                    if f.kind == FeatKind::Spike && !self.holes.as_ref().map_or(false, |hl| hl.is_black(i)) && spike_touch(x, y, r, f.cx, f.cy, self.phys.spike_outer) {
                        return Some((f.cx, f.cy, "spike"));
                    }
                }
            }
        }
        let tk = t as f64;
        for n in 0..self.traps.saws.len() {
            if self.traps.saws[n].b.l != l as i64 {
                continue;
            }
            let (sx, sy) = self.traps.saw_at(n, tk, &self.feats);
            let g = r + self.traps.saws[n].r - super::traps::SAW_GRACE;
            if (x - sx) * (x - sx) + (y - sy) * (y - sy) < g * g {
                return Some((sx, sy, "saw"));
            }
        }
        None
    }

    /// hitFoe(f, n, by, push, knock): health off, a push (not the heavy ones), a stagger; down, XP, gold and loot
    fn dg_hit_foe(&mut self, fi: usize, n: f64, by: Option<usize>, push: Option<(f64, f64)>, knock: f64) {
        if self.dg().foes[fi].hp <= 0.0 || self.dg().foes[fi].gone {
            return;
        }
        let t = self.tick;
        let g = self.dg_gravity();
        {
            let d = self.dg_mut();
            d.foes[fi].hp -= n;
            d.changed = true;
        }
        let f = self.dg().foes[fi].clone();
        let fd = &FOES[f.k];
        if let Some((px, py)) = push.filter(|_| fd.dens < 10.0) {
            let (vx, vy) = (self.sim.body(f.h).vx, self.sim.body(f.h).vy);
            let s = fd.r / 0.45;
            let k = knock / f64::max(1.0, fd.dens * (s * s));
            self.sim.set_velocity(f.h, vx + px * k, vy + py * if g { k * 0.5 } else { k });
            if !fd.boss {
                self.dg_mut().foes[fi].stag = t + 10;
            }
        }
        if f.hp > 0.0 {
            return;
        }
        let (qx, qy) = self.dg_foe_pos(&f);
        self.sim.destroy_ball(f.h, f.sh);
        self.dg_mut().foes[fi].gone = true;
        self.dg_mut().foes.retain(|o| !o.gone);
        let killer = by.map(|b| self.players[b].id).filter(|&id| self.dg_hero(id).is_some());
        if let Some(id) = killer {
            self.dg_hero_mut(id).unwrap().k += 1.0;
        }
        if let Some(b) = by {
            self.players[b].ext.stats.tags += 1;
        }
        for k in self.mini_playing() {
            let id = self.players[k].id;
            if self.dg_hero(id).is_some() {
                let xp = if Some(id) == killer { fd.xp } else { (fd.xp / 2.0).ceil() };
                self.dg_give_xp(k, xp);
            }
        }
        if fd.boss {
            self.dg_mut().boss_id = 0;
            let rest = std::mem::take(&mut self.dg_mut().foes);
            for o in rest {
                self.sim.destroy_ball(o.h, o.sh);
            }
            let gold = fd.gold;
            for (_, h) in self.dg_mut().heroes.iter_mut() {
                h.g += gold;
            }
            self.dg_finish(true);
            return;
        }
        self.dg_drop(qx, qy, f.k);
    }
    fn dg_give_xp(&mut self, k: usize, n: f64) {
        if n == 0.0 {
            return;
        }
        let id = self.players[k].id;
        let bot = self.players[k].bot.is_some();
        let mut ups = vec![];
        {
            let h = self.dg_hero_mut(id).unwrap();
            h.xp += n;
            while h.xp >= h.nx {
                h.xp -= h.nx;
                h.lv += 1.0;
                h.nx = xp_for(h.lv);
                h.mx += LV_HP;
                h.hp = h.mx.min(h.hp + LV_HP);
                h.dmg += LV_DMG;
                ups.push(h.lv);
            }
        }
        if !bot {
            for lv in ups {
                self.tell(id, &format!("Level {lv}. More health, harder hits."));
            }
        }
        self.dg_mut().changed = true;
    }
    /// drop(): gold where it fell, and maybe something else beside it
    fn dg_drop(&mut self, x: f64, y: f64, k: usize) {
        let t = self.tick;
        let v = FOES[k].gold + (self.random() * 2.0).floor();
        let roll = self.random();
        let side = if self.dg_gravity() { (0.6, 0.0) } else { (0.5, 0.35) };
        let d = self.dg_mut();
        let mut add = |kind: &'static str, dx: f64, dy: f64, v: Option<f64>| {
            let n = d.n;
            d.n += 1;
            d.loot.push(Loot { n, k: kind, x: r2(x + dx), y: r2(y + dy), v: v.filter(|&v| v != 0.0), at: t });
        };
        add("gold", 0.0, 0.0, Some(v));
        if roll < 0.22 {
            add("heal", side.0, side.1, None);
        } else if roll < 0.29 {
            add("dmg", side.0, side.1, None);
        } else if roll < 0.35 {
            add("spd", side.0, side.1, None);
        } else if roll < 0.42 {
            add("shield", side.0, side.1, None);
        }
        d.changed = true;
    }
    fn dg_pickups(&mut self) {
        let t = self.tick;
        let before = self.dg().loot.len();
        self.dg_mut().loot.retain(|l| t - l.at < LOOT_LIFE);
        for k in self.mini_live() {
            let id = self.players[k].id;
            if self.dg_hero(id).is_none() {
                continue;
            }
            let (qx, qy) = self.mini_pos(k);
            let copy: Vec<Loot> = self.dg().loot.clone();
            for l in copy {
                if js_hypot(qx - l.x, qy - l.y) > LOOT_REACH {
                    continue;
                }
                let h = self.dg_hero_mut(id).unwrap();
                if l.k == "heal" && h.hp >= h.mx {
                    continue;
                }
                if l.k == "spd" && h.spd >= LOOT_SPD_MAX {
                    continue;
                }
                match l.k {
                    "gold" => h.g += l.v.unwrap_or(1.0),
                    "heal" => h.hp = h.mx.min(h.hp + LOOT_HEAL),
                    "dmg" => h.dmg += LOOT_DMG,
                    "spd" => h.spd += 1.0,
                    _ => h.sh = LOOT_SHIELD,
                }
                let d = self.dg_mut();
                d.loot.retain(|o| o.n != l.n);
                d.changed = true;
            }
        }
        if self.dg().loot.len() != before {
            self.dg_mut().changed = true;
        }
    }
    /// Space: a dash that hurts what it touches
    fn dg_strikes(&mut self) {
        for k in self.mini_live() {
            let id = self.players[k].id;
            let Some(hc) = self.dg_hero(id).map(|h| h.cd) else { continue };
            let cd = self.players[k].dash_cd;
            if cd > hc {
                self.dg_hero_mut(id).unwrap().struck.clear();
            }
            if !striking(cd) {
                continue;
            }
            let (qx, qy) = self.mini_pos(k);
            let r = self.radius_of(k);
            let copy: Vec<Foe> = self.dg().foes.clone();
            for f in copy {
                if self.dg_hero(id).unwrap().struck.contains(&f.id) {
                    continue;
                }
                // (a foe the boss's fall took: Node reads a destroyed body here; the run is over anyway)
                let Some(fi) = self.dg().foes.iter().position(|o| o.id == f.id && !o.gone) else { continue };
                let (fx, fy) = self.dg_foe_pos(&f);
                let (dx, dy) = (fx - qx, fy - qy);
                let dd = js_hypot(dx, dy);
                if dd > r + FOES[f.k].r + STRIKE_REACH {
                    continue;
                }
                self.dg_hero_mut(id).unwrap().struck.push(f.id);
                let st = self.dg().foes[fi].s;
                if f.k == STONEBACK && st != FS_STUN {
                    continue;
                }
                let mul = if st == FS_STUN { 2.0 } else { 1.0 };
                let dmg = self.dg_hero(id).unwrap().dmg;
                self.dg_hit_foe(fi, dmg * mul, Some(k), Some(if dd > 0.01 { (dx / dd, dy / dd) } else { (1.0, 0.0) }), STRIKE_KNOCK);
            }
        }
    }
    /// landing on a foe's back (side view): a bounce and a hit
    fn dg_stomps(&mut self) {
        if !self.dg_gravity() {
            return;
        }
        let t = self.tick;
        for k in self.mini_live() {
            let id = self.players[k].id;
            if self.dg_hero(id).is_none() {
                continue;
            }
            let (qx, qy) = self.mini_pos(k);
            let (pvy, r, h) = (self.players[k].pvy, self.radius_of(k), self.players[k].h);
            let mut fi = 0;
            while fi < self.dg().foes.len() {
                let f = self.dg().foes[fi].clone();
                let (fx, fy) = self.dg_foe_pos(&f);
                if !stomp_on(qx, qy, pvy, r, fx, fy, FOES[f.k].r) {
                    fi += 1;
                    continue;
                }
                let vx = self.sim.body(h).vx;
                self.sim.set_velocity(h, vx, -STOMP_UP);
                let hero = self.dg_hero_mut(id).unwrap();
                hero.inv = hero.inv.max(t + 20);
                if t >= hero.stomp_next {
                    hero.stomp_next = t + 12;
                    let dmg = js_round(hero.dmg * if f.s == FS_STUN { 2.4 } else { 1.6 });
                    self.dg_hit_foe(fi, dmg, Some(k), None, STRIKE_KNOCK);
                }
                break;
            }
        }
    }
    fn dg_move_shots(&mut self) {
        let t = self.tick;
        // (the list as it is stays the game's while they move: a win in the middle publishes it so)
        let shots = self.dg().shots.clone();
        let mut keep = vec![];
        for s in shots {
            let (ax, ay, done) = s.at_tick(t);
            let mut gone = done;
            if s.by != 0 {
                let by = self.idx(s.by);
                let dmg = self.dg_hero(s.by).map_or(HERO_DMG, |h| h.dmg);
                let mut fi = 0;
                while fi < self.dg().foes.len() {
                    let f = self.dg().foes[fi].clone();
                    let (fx, fy) = self.dg_foe_pos(&f);
                    if js_hypot(fx - ax, fy - ay) > FOES[f.k].r + BOLT_RADIUS {
                        fi += 1;
                        continue;
                    }
                    gone = true;
                    if f.k == STONEBACK && f.s != FS_STUN {
                        break;
                    }
                    let n = js_round(dmg * BOLT_SHARE * if f.s == FS_STUN { 2.0 } else { 1.0 });
                    self.dg_hit_foe(fi, n, by, Some((s.dx, s.dy)), 3.0);
                    break;
                }
            } else {
                for k in self.mini_live() {
                    let (qx, qy) = self.mini_pos(k);
                    if js_hypot(qx - ax, qy - ay) > self.radius_of(k) + SHOT_RADIUS {
                        continue;
                    }
                    self.dg_hurt(k, SPIT_DMG, HERO_SAFE, "tag");
                    gone = true;
                    break;
                }
            }
            if gone {
                self.dg_mut().changed = true;
            } else {
                keep.push(s);
            }
        }
        self.dg_mut().shots = keep;
    }
    fn dg_move_waves(&mut self) {
        let t = self.tick;
        // (the list as it is stays the game's while they move: a win in the middle publishes it so)
        let waves = self.dg().waves.clone();
        let mut keep = vec![];
        for w in waves {
            let (d, done) = w.at_tick(t);
            if !self.dg().wave_hit.iter().any(|x| x.0 == w.n) {
                self.dg_mut().wave_hit.push((w.n, vec![]));
            }
            for k in self.mini_live() {
                let id = self.players[k].id;
                if self.dg().wave_hit.iter().find(|x| x.0 == w.n).unwrap().1.contains(&id) {
                    continue;
                }
                let (qx, qy) = self.mini_pos(k);
                let r = self.radius_of(k);
                let on = if w.dir != 0.0 { (qx - (w.x + w.dir * d)).abs() < 0.7 && qy + r > w.y - 0.5 } else { (js_hypot(qx - w.x, qy - w.y) - d).abs() < 0.45 + r * 0.5 };
                if on {
                    self.dg_mut().wave_hit.iter_mut().find(|x| x.0 == w.n).unwrap().1.push(id);
                    self.dg_hurt(k, 18.0, HERO_SAFE, "tag");
                }
            }
            if done {
                let dg = self.dg_mut();
                dg.wave_hit.retain(|x| x.0 != w.n);
                dg.changed = true;
            } else {
                keep.push(w);
            }
        }
        self.dg_mut().waves = keep;
    }
    fn dg_move_rocks(&mut self) {
        let t = self.tick;
        // (the list as it is stays the game's while they move: a win in the middle publishes it so)
        let rocks = self.dg().rocks.clone();
        let mut keep = vec![];
        for r in rocks {
            let (y, falling, done) = r.at_tick(t);
            if falling {
                if !self.dg().rock_hit.iter().any(|x| x.0 == r.n) {
                    self.dg_mut().rock_hit.push((r.n, vec![]));
                }
                for k in self.mini_live() {
                    let id = self.players[k].id;
                    let (qx, qy) = self.mini_pos(k);
                    let hit = self.dg().rock_hit.iter().find(|x| x.0 == r.n).unwrap().1.contains(&id);
                    if !hit && js_hypot(qx - r.x, qy - y) < self.radius_of(k) + 0.45 {
                        self.dg_mut().rock_hit.iter_mut().find(|x| x.0 == r.n).unwrap().1.push(id);
                        self.dg_hurt(k, 16.0, HERO_SAFE, "tag");
                    }
                }
            }
            if done {
                let dg = self.dg_mut();
                dg.rock_hit.retain(|x| x.0 != r.n);
                dg.changed = true;
            } else {
                keep.push(r);
            }
        }
        self.dg_mut().rocks = keep;
    }
    /// foes touching players hurt them (not a stomp from above)
    fn dg_contacts(&mut self) {
        let g = self.dg_gravity();
        let mut fi = 0;
        while fi < self.dg().foes.len() {
            let f = self.dg().foes[fi].clone();
            fi += 1;
            let fd = &FOES[f.k];
            if fd.touch == 0.0 {
                continue;
            }
            let (fx, fy) = self.dg_foe_pos(&f);
            for k in self.mini_live() {
                let (qx, qy) = self.mini_pos(k);
                let r = self.radius_of(k);
                if js_hypot(qx - fx, qy - fy) > r + fd.r + 0.06 {
                    continue;
                }
                if g && qy < fy - fd.r * 0.45 {
                    continue;
                }
                self.dg_hurt(k, if f.s == FS_CHARGE { fd.touch * 2.0 } else { fd.touch }, HERO_SAFE, "tag");
            }
        }
    }
    fn dg_lava_burn(&mut self) {
        if self.dg().lava.is_none() {
            return;
        }
        let top = lava_top(self.dg().lava.as_ref(), self.tick);
        for k in self.mini_live() {
            let (_, qy) = self.mini_pos(k);
            if qy + self.radius_of(k) * 0.4 > top {
                self.dg_hurt(k, LAVA_DMG, HERO_SAFE, "tag");
            }
        }
    }

    /// botBolts: each live bot, when its time comes (35 to 59 ticks), a bolt at the nearest foe it sees within 10 (not
    /// Stoneback unless dazed); the room's own, whoever thinks for the bots' keys (the bot brain: brainx.rs)
    fn dg_bot_bolts(&mut self) {
        let t = self.tick;
        for k in self.mini_live() {
            let id = self.players[k].id;
            if self.players[k].bot.is_none() || t < super::mini::get(&self.dg().bot_next, id).unwrap_or(0) {
                continue;
            }
            let next = t + 35 + (self.random() * 25.0).floor() as u32;
            super::mini::set(&mut self.dg_mut().bot_next, id, next);
            let q = self.mini_pos(k);
            let (mut best, mut bd) = (None, 10.0);
            for f in self.dg().foes.clone() {
                if f.k == STONEBACK && f.s != FS_STUN {
                    continue;
                }
                let fq = self.dg_foe_pos(&f);
                let d = js_hypot(fq.0 - q.0, fq.1 - q.1);
                if d < bd && self.dg_sees(q, fq) {
                    bd = d;
                    best = Some(fq);
                }
            }
            let Some(fq) = best else { continue };
            if let Some(d) = super::egg::unit(fq.0 - q.0, fq.1 - q.1) {
                self.dg_fire_bolt(k, d);
            }
        }
    }
    /// (the bot brain) Dungeon.botExtra: the foes now ([id, kind, x, y, home, state, dx or null, dy or null]), the
    /// rooms cleared, each live ball's [id, dash rest] (a rest), each hero's [id, health, most], the loot, the room, and
    /// on a side-view map "g": the phase, the lava, Stoneback's health, end of state and attack (FEATS brain-lava)
    pub(crate) fn dg_brain_x(&self) -> String {
        let d = self.dg();
        let opt = |v: Option<f64>| v.map_or(Value::Null, |x| json!(x));
        let f: Vec<Value> = d.foes.iter().filter(|f| !f.gone).map(|f| {
            let (x, y) = self.dg_foe_pos(f);
            json!([f.id, FOES[f.k].k, x, y, f.home, f.s, opt(f.dx), opt(f.dy)])
        }).collect();
        let h: Vec<Value> = d.heroes.iter().map(|(id, h)| json!([id, h.hp, h.mx])).collect();
        let l: Vec<Value> = d.loot.iter().map(|l| { let mut v = json!({ "n": l.n, "k": l.k, "x": l.x, "y": l.y, "at": l.at }); if let Some(x) = l.v { v["v"] = json!(x); } v }).collect();
        // (each live ball's dash rest, the players' order: the brain's copy has none of its own)
        let dr: Vec<Value> = self.mini_live().into_iter().filter(|&k| self.players[k].dash_cd > 0).map(|k| json!([self.players[k].id, self.players[k].dash_cd])).collect();
        let mut x = json!({ "c": d.cleared, "d": dr, "f": f, "h": h, "l": l, "r": d.cur });
        // (the side-view arena: the phase, the lava and Stoneback's [id, health, most, end of state, attack], which
        // lavaKeys and botTarget read; a brain before these takes none of it)
        if self.dg_gravity() {
            let b = d.foes.iter().filter(|f| !f.gone).find(|f| f.k == STONEBACK).map_or(Value::Null, |b| json!([b.id, jn(b.hp), jn(b.mx), b.su, b.a.map_or(Value::Null, |a| json!(a))]));
            let v = d.lava.as_ref().map_or(Value::Null, |l| json!({ "y0": jn(l.y0), "y1": jn(l.y1), "at": l.at, "dur": l.dur }));
            x["g"] = json!({ "b": b, "p": d.phase, "v": v });
        }
        super::runs::canon_json(&x)
    }

    // ---------- foes ----------

    /// steps to the nearest live player from each open tile (shut doors and spikes block)
    fn dg_build_field(&mut self) {
        self.dg_mut().field_at = self.tick as i64;
        let (w, h) = (self.w as i64, self.h as i64);
        let n = (w * h) as usize;
        let mut f = vec![-1i16; n];
        let mut q: Vec<i64> = vec![];
        for k in self.mini_live() {
            let (x, y) = self.mini_pos(k);
            let c = y.floor() as i64 * w + x.floor() as i64;
            if c >= 0 && (c as usize) < n && f[c as usize] < 0 {
                f[c as usize] = 0;
                q.push(c);
            }
        }
        let mut i = 0;
        while i < q.len() {
            let c = q[i];
            let (x, y) = (c % w, c / w);
            for (dx, dy) in DIRS {
                let (nx, ny) = (x + dx, y + dy);
                if nx < 0 || ny < 0 || nx >= w || ny >= h {
                    continue;
                }
                let nc = (ny * w + nx) as usize;
                if f[nc] >= 0 || self.dg_blocked(nx, ny) {
                    continue;
                }
                if dx != 0 && dy != 0 && (self.dg_blocked(x + dx, y) || self.dg_blocked(x, y + dy)) {
                    continue;
                }
                f[nc] = f[c as usize] + 1;
                q.push(nc as i64);
            }
            i += 1;
        }
        self.dg_mut().field = Some(f);
    }
    fn dg_blocked(&self, x: i64, y: i64) -> bool {
        if x < 0 || y < 0 || x >= self.w as i64 || y >= self.h as i64 {
            return true;
        }
        let k = y * self.w as i64 + x;
        if super::mini::solid_char(self.grid.get(y as usize).and_then(|r| r.get(x as usize)).copied()) {
            return true;
        }
        let d = self.dg();
        if d.spike_at.contains(&k) {
            return true;
        }
        d.bwall_at.get(&k).map_or(false, |bw| bw.iter().any(|&i| self.feats.get(i).map_or(1, |f| f.s) != 0))
    }
    /// the way from here toward the players (down the field), or straight at `to` when it's near and in sight
    fn dg_way_to(&mut self, fi: usize, to: (f64, f64)) -> Option<(f64, f64)> {
        let f = self.dg().foes[fi].clone();
        let (qx, qy) = self.dg_foe_pos(&f);
        let (dx, dy) = (to.0 - qx, to.1 - qy);
        let dd = js_hypot(dx, dy);
        if dd < 0.01 {
            return None;
        }
        if dd < 3.0 || self.dg_sees((qx, qy), to) {
            return Some((dx / dd, dy / dd));
        }
        let w = self.w as i64;
        let Some(fld) = self.dg().field.as_ref() else { return Some((dx / dd, dy / dd)) };
        let (x, y) = (qx.floor() as i64, qy.floor() as i64);
        let here = fld.get((y * w + x) as usize).copied().map_or(-1i32, |v| v as i32);
        let mut best: Option<(f64, f64)> = None;
        let mut bv: i32 = if here >= 0 { here } else { 1_000_000_000 };
        for (ox, oy) in DIRS {
            let (nx, ny) = (x + ox, y + oy);
            if nx < 0 || ny < 0 || nx >= w || ny >= self.h as i64 {
                continue;
            }
            let v = fld[(ny * w + nx) as usize] as i32;
            if v < 0 || v >= bv {
                continue;
            }
            if ox != 0 && oy != 0 && (self.dg_blocked(x + ox, y) || self.dg_blocked(x, y + oy)) {
                continue;
            }
            bv = v;
            best = Some((nx as f64 + 0.5 - qx, ny as f64 + 0.5 - qy));
        }
        let Some(b) = best else { return Some((dx / dd, dy / dd)) };
        let l = js_hypot(b.0, b.1);
        let l = if l == 0.0 { 1.0 } else { l };
        Some((b.0 / l, b.1 / l))
    }
    fn dg_sees(&mut self, a: (f64, f64), b: (f64, f64)) -> bool {
        let (dx, dy) = (b.0 - a.0, b.1 - a.1);
        let dd = js_hypot(dx, dy);
        if dd < 0.01 {
            return true;
        }
        self.dg_reach(a.0, a.1, dx / dd, dy / dd, 0.2, dd + 0.5) >= dd - 0.6
    }
    /// nearest(q): the nearest live player
    fn dg_nearest(&self, q: (f64, f64)) -> Option<usize> {
        let (mut best, mut bd) = (None, f64::INFINITY);
        for k in self.mini_live() {
            let (x, y) = self.mini_pos(k);
            let d = js_hypot(x - q.0, y - q.1);
            if d < bd {
                bd = d;
                best = Some(k);
            }
        }
        best
    }
    fn dg_set_state(&mut self, fi: usize, s: u8, ticks: f64, a: Option<&'static str>) {
        let t = self.tick;
        let d = self.dg_mut();
        let f = &mut d.foes[fi];
        f.s = s;
        f.s0 = t;
        f.su = t + f64::max(1.0, js_round(ticks)) as u32;
        if let Some(a) = a {
            f.a = Some(a);
        }
        d.changed = true;
    }

    /// think(f): a foe's keys this tick
    fn dg_think(&mut self, fi: usize) -> u32 {
        let t = self.tick;
        let f = self.dg().foes[fi].clone();
        let q = self.dg_foe_pos(&f);
        let target = self.dg_nearest(q);
        if f.k == STONEBACK {
            return self.dg_stoneback(fi, target);
        }
        if f.k == WARDEN {
            return self.dg_warden(fi, target);
        }
        let Some(tk) = target else { return 0 };
        let tq = self.mini_pos(tk);
        let dist = js_hypot(tq.0 - q.0, tq.1 - q.1);
        match f.k {
            GRUB => {
                let Some(w) = self.dg_way_to(fi, tq) else { return 0 };
                let wob = crate::jsmath::sin((t as f64 + f.id as f64 * 37.0) / 23.0) * 0.35;
                keys_for(w.0 - w.1 * wob, w.1 + w.0 * wob)
            }
            SPITTER => {
                if f.s == FS_WIND {
                    if t < f.su {
                        return 0;
                    }
                    let th = self.players[tk].h;
                    let (lx, ly) = (self.sim.body(th).vx, self.sim.body(th).vy);
                    let (ax, ay) = (tq.0 + lx * dist / SPIT_SPEED * 0.5, tq.1 + ly * dist / SPIT_SPEED * 0.5);
                    self.dg_foe_shot(q.0, q.1, ax, ay, FOES[SPITTER].r, 0.0);
                    self.dg_set_state(fi, FS_MOVE, 1.0, None);
                    let next = t + 110 + (self.random() * 40.0).floor() as u32;
                    self.dg_mut().foes[fi].next = next;
                    return 0;
                }
                let see = self.dg_sees(q, tq);
                if see && dist < 11.0 && t >= f.next {
                    self.dg_set_state(fi, FS_WIND, 24.0, None);
                    return 0;
                }
                if t % 90 == f.id as u32 % 90 {
                    self.dg_mut().foes[fi].side = -f.side;
                }
                let side = self.dg().foes[fi].side;
                let dl = if dist == 0.0 { 1.0 } else { dist };
                let (ux, uy) = ((tq.0 - q.0) / dl, (tq.1 - q.1) / dl);
                if dist < 4.0 {
                    return keys_for(-ux + uy * side * 0.5, -uy - ux * side * 0.5);
                }
                if dist > 7.0 || !see {
                    return self.dg_way_to(fi, tq).map_or(0, |w| keys_for(w.0, w.1));
                }
                keys_for(-uy * side, ux * side)
            }
            BRUTE => self.dg_charger(fi, target, 45.0, 75.0),
            NEST => {
                let kids: Vec<u8> = f.kids.clone().unwrap_or_default().into_iter().filter(|id| self.dg().foes.iter().any(|o| o.id == *id)).collect();
                self.dg_mut().foes[fi].kids = Some(kids.clone());
                if f.s == FS_WIND && t >= f.su {
                    self.dg_set_state(fi, FS_MOVE, 1.0, None);
                    let a = self.random() * std::f64::consts::PI * 2.0;
                    let g = self.dg_spawn_foe(GRUB, q.0 + crate::jsmath::cos(a) * 1.25, q.1 + crate::jsmath::sin(a) * 1.25, f.home, 1);
                    if let Some(g) = g {
                        if let Some(o) = self.dg_mut().foes.iter_mut().find(|o| o.id == f.id) {
                            o.kids.get_or_insert_with(Vec::new).push(g);
                        }
                    }
                    if let Some(o) = self.dg_mut().foes.iter_mut().find(|o| o.id == f.id) {
                        o.next = t + 240;
                    }
                } else if f.s == FS_MOVE && t >= f.next && kids.len() < 3 && dist < 16.0 {
                    self.dg_set_state(fi, FS_WIND, 36.0, None);
                }
                0
            }
            _ => 0,
        }
    }
    /// charger: wind up facing a player, charge one of eight ways; into a wall, dazed
    fn dg_charger(&mut self, fi: usize, target: Option<usize>, wind: f64, stun: f64) -> u32 {
        let t = self.tick;
        let f = self.dg().foes[fi].clone();
        let q = self.dg_foe_pos(&f);
        if f.s == FS_WIND {
            if t < f.su {
                return 0;
            }
            self.dg_set_state(fi, FS_CHARGE, 60.0, None);
            return keys_for(f.dx.unwrap_or(1.0), f.dy.unwrap_or(0.0));
        }
        if f.s == FS_CHARGE {
            let (vx, vy) = (self.sim.body(f.h).vx, self.sim.body(f.h).vy);
            let k = keys_for(f.dx.unwrap_or(1.0), f.dy.unwrap_or(0.0));
            if t - f.s0 > 10 && js_hypot(vx, vy) < 2.2 {
                // (stopped short: a wall (dazed) or a ball (just a rest))
                let ahead = self.dg_reach(q.0, q.1, f.dx.unwrap_or(1.0), f.dy.unwrap_or(0.0), FOES[f.k].r, 2.0) < 0.4;
                self.dg_set_state(fi, if ahead { FS_STUN } else { FS_REST }, if ahead { stun } else { 30.0 }, None);
                let next = t + 120 + (self.random() * 60.0).floor() as u32;
                let o = &mut self.dg_mut().foes[fi];
                o.dx = None;
                o.dy = None;
                o.next = next;
                return 0;
            }
            if t >= f.su {
                self.dg_set_state(fi, FS_REST, 25.0, None);
                let o = &mut self.dg_mut().foes[fi];
                o.dx = None;
                o.dy = None;
                o.next = t + 120;
                return 0;
            }
            return k;
        }
        if f.s == FS_STUN || f.s == FS_REST {
            if t < f.su {
                return 0;
            }
            self.dg_set_state(fi, FS_MOVE, 1.0, None);
        }
        let Some(tk) = target else { return 0 };
        let tq = self.mini_pos(tk);
        let dist = js_hypot(tq.0 - q.0, tq.1 - q.1);
        if t >= self.dg().foes[fi].next && dist < 8.0 && self.dg_sees(q, tq) {
            let k = keys_for((tq.0 - q.0) / dist, (tq.1 - q.1) / dist);
            let (wx, wy) = way_of(k);
            let o = &mut self.dg_mut().foes[fi];
            o.dx = Some(wx);
            o.dy = Some(wy);
            self.dg_set_state(fi, FS_WIND, wind, None);
            return 0;
        }
        self.dg_way_to(fi, tq).map_or(0, |w| keys_for(w.0, w.1))
    }
    /// foeShot: a foe's shot from (x, y) at (tx, ty), turned by `spread`, from just clear of it to the wall
    fn dg_foe_shot(&mut self, x: f64, y: f64, tx: f64, ty: f64, r: f64, spread: f64) {
        let Some(d0) = super::egg::unit(tx - x, ty - y) else { return };
        let a = crate::jsmath::atan2(d0.1, d0.0) + spread;
        let d = (crate::jsmath::cos(a), crate::jsmath::sin(a));
        let (sx, sy) = (x + d.0 * (r + 0.3), y + d.1 * (r + 0.3));
        let max = r2(self.dg_reach(sx, sy, d.0, d.1, SHOT_RADIUS, 40.0));
        let t = self.tick;
        let dg = self.dg_mut();
        let n = dg.n;
        dg.n += 1;
        dg.shots.push(Shot { n, x: r2(sx), y: r2(sy), dx: r2(d.0), dy: r2(d.1), at: t, sp: SPIT_SPEED, max, by: 0 });
        dg.changed = true;
    }

    /// the Warden (top-down boss): bursts, charges, grubs, a ring wave
    fn dg_warden(&mut self, fi: usize, target: Option<usize>) -> u32 {
        let t = self.tick;
        let f = self.dg().foes[fi].clone();
        let q = self.dg_foe_pos(&f);
        let half = f.hp < f.mx / 2.0;
        let k = if half { 0.7 } else { 1.0 };
        if half && self.dg().phase == 0 {
            self.dg_mut().phase = 1;
            self.system("The Warden is angry.", None);
            self.dg_mut().changed = true;
        }
        let tq = target.map(|tk| self.mini_pos(tk));
        if f.s == FS_MOVE {
            if let Some(tq) = tq.filter(|_| t >= f.next) {
                let pool: Vec<&'static str> = ["ring", "charge", "summon", "wave"].into_iter().filter(|a| Some(*a) != f.a).collect();
                let a = pool[(self.random() * pool.len() as f64).floor() as usize];
                self.dg_mut().foes[fi].left = Some(if a == "ring" { 3.0 } else if a == "charge" { 3.0 } else { 1.0 });
                self.dg_warden_wind(fi, a, tq, k);
                return 0;
            }
            let Some(tq) = tq else { return 0 };
            return self.dg_way_to(fi, tq).map_or(0, |w| keys_for(w.0, w.1));
        }
        if f.a == Some("charge") && (f.s == FS_WIND || f.s == FS_CHARGE) {
            let keys = self.dg_charger(fi, target, 0.0, 0.0);
            // (charger ends a charge in a rest or a daze: the Warden goes again until it's done its three)
            let s = self.dg().foes[fi].s;
            if s == FS_REST || s == FS_STUN {
                let left = self.dg().foes[fi].left.unwrap_or(1.0) - 1.0;
                self.dg_mut().foes[fi].left = Some(left);
                match tq {
                    Some(tq) if left > 0.0 && s == FS_REST => self.dg_warden_wind(fi, "charge", tq, k),
                    _ => self.dg_set_state(fi, FS_STUN, if s == FS_STUN { 80.0 } else { 40.0 }, Some("charge")),
                }
            }
            return keys;
        }
        if t < f.su {
            return 0;
        }
        if f.s == FS_WIND {
            match f.a {
                Some("ring") => {
                    let n = if half { 18 } else { 14 };
                    let off = f.left.unwrap_or(0.0) * 0.37;
                    for i in 0..n {
                        let a = off + (i as f64 / n as f64) * std::f64::consts::PI * 2.0;
                        self.dg_foe_shot(q.0, q.1, q.0 + crate::jsmath::cos(a), q.1 + crate::jsmath::sin(a), FOES[WARDEN].r, 0.0);
                    }
                    let left = f.left.unwrap_or(1.0) - 1.0;
                    self.dg_mut().foes[fi].left = Some(left);
                    if left > 0.0 {
                        self.dg_set_state(fi, FS_WIND, 22.0 * k, None);
                    } else {
                        self.dg_set_state(fi, FS_REST, 40.0 * k, None);
                    }
                }
                Some("summon") => {
                    for i in 0..(if half { 4 } else { 3 }) {
                        let a = (i as f64 / 3.0) * std::f64::consts::PI * 2.0 + t as f64;
                        self.dg_spawn_foe(GRUB, q.0 + crate::jsmath::cos(a) * 2.2, q.1 + crate::jsmath::sin(a) * 2.2, f.home, 1);
                    }
                    self.dg_set_state(fi, FS_REST, 40.0 * k, None);
                }
                Some("wave") => {
                    let dg = self.dg_mut();
                    let n = dg.n;
                    dg.n += 1;
                    dg.waves.push(Wave { n, x: r2(q.0), y: r2(q.1), dir: 0.0, at: t, sp: 6.5, max: 13.0 });
                    self.dg_set_state(fi, FS_REST, 50.0 * k, None);
                }
                _ => self.dg_set_state(fi, FS_REST, 30.0, None),
            }
            return 0;
        }
        // (rested or dazed: back to walking)
        self.dg_set_state(fi, FS_MOVE, 1.0, None);
        let next = t + js_round((if half { 50.0 } else { 80.0 }) + self.random() * 30.0) as u32;
        self.dg_mut().foes[fi].next = next;
        0
    }
    fn dg_warden_wind(&mut self, fi: usize, a: &'static str, tq: (f64, f64), k: f64) {
        let f = self.dg().foes[fi].clone();
        let q = self.dg_foe_pos(&f);
        if a == "charge" {
            let d = js_hypot(tq.0 - q.0, tq.1 - q.1);
            let d = if d == 0.0 { 1.0 } else { d };
            let (wx, wy) = way_of(keys_for((tq.0 - q.0) / d, (tq.1 - q.1) / d));
            let o = &mut self.dg_mut().foes[fi];
            o.dx = Some(wx);
            o.dy = Some(wy);
        } else {
            let o = &mut self.dg_mut().foes[fi];
            o.dx = None;
            o.dy = None;
        }
        self.dg_set_state(fi, FS_WIND, (if a == "charge" { 38.0 } else if a == "wave" { 55.0 } else { 42.0 }) * k, Some(a));
    }

    /// Stoneback (side view): slams, volleys, charges, rocks; phases change the arena
    fn dg_stoneback(&mut self, fi: usize, target: Option<usize>) -> u32 {
        let t = self.tick;
        let f = self.dg().foes[fi].clone();
        let q = self.dg_foe_pos(&f);
        let frac = f.hp / f.mx;
        let ph = if frac > 2.0 / 3.0 { 0 } else if frac > 1.0 / 3.0 { 1 } else { 2 };
        if ph > self.dg().phase {
            self.dg_new_phase(ph);
        }
        let k = [1.0, 0.8, 0.65][self.dg().phase];
        let tq = target.map(|tk| self.mini_pos(tk));
        let towards = tq.map_or(0, |tq| if tq.0 > q.0 { KEY_RIGHT } else { KEY_LEFT });
        match f.s {
            FS_MOVE => {
                if let Some(tq) = tq.filter(|_| t >= f.next) {
                    let pool: Vec<&'static str> = ["slam", "volley", "charge", "rocks"].into_iter().filter(|a| Some(*a) != f.a).collect();
                    let a = pool[(self.random() * pool.len() as f64).floor() as usize];
                    let phase = self.dg().phase;
                    let o = &mut self.dg_mut().foes[fi];
                    o.left = Some(if a == "slam" && phase == 2 { 2.0 } else if a == "volley" && phase > 0 { 2.0 } else { 1.0 });
                    if a == "charge" {
                        o.dx = Some(if tq.0 > q.0 { 1.0 } else { -1.0 });
                        o.dy = Some(0.0);
                    } else {
                        o.dx = None;
                        o.dy = None;
                    }
                    self.dg_set_state(fi, FS_WIND, (if a == "charge" { 55.0 } else if a == "slam" { 45.0 } else if a == "volley" { 36.0 } else { 32.0 }) * k, Some(a));
                    return 0;
                }
                if tq.map_or(false, |tq| (tq.0 - q.0).abs() > 2.0) { towards } else { 0 }
            }
            FS_WIND => {
                if t < f.su {
                    return 0;
                }
                if f.a == Some("charge") {
                    self.dg_set_state(fi, FS_CHARGE, 200.0, None);
                    return if f.dx.unwrap_or(0.0) > 0.0 { KEY_RIGHT } else { KEY_LEFT };
                }
                if f.a == Some("slam") {
                    let vx = self.sim.body(f.h).vx;
                    self.sim.set_velocity(f.h, vx * 0.3, -13.0);
                    self.dg_set_state(fi, FS_REST, 120.0, Some("air"));
                    return 0;
                }
                if f.a == Some("volley") {
                    if let Some(tq) = tq {
                        for i in -2i32..=2 {
                            self.dg_foe_shot(q.0, q.1 - 0.6, tq.0, tq.1, FOES[STONEBACK].r * 0.6, i as f64 * 0.2);
                        }
                    }
                }
                if f.a == Some("rocks") {
                    self.dg_drop_rocks();
                }
                let left = f.left.unwrap_or(1.0) - 1.0;
                self.dg_mut().foes[fi].left = Some(left);
                if left > 0.0 {
                    self.dg_set_state(fi, FS_WIND, 30.0 * k, None);
                } else {
                    self.dg_set_state(fi, FS_REST, 35.0 * k, f.a);
                }
                0
            }
            FS_CHARGE => {
                let vx = self.sim.body(f.h).vx;
                if (t - f.s0 > 12 && vx.abs() < 1.5) || t >= f.su {
                    let phase = self.dg().phase;
                    self.dg_set_state(fi, FS_STUN, [150.0, 130.0, 110.0][phase], Some("charge"));
                    let o = &mut self.dg_mut().foes[fi];
                    o.dx = None;
                    o.dy = None;
                    self.system("Stoneback is dazed. Strike it.", None);
                    return 0;
                }
                if f.dx.unwrap_or(0.0) > 0.0 { KEY_RIGHT } else { KEY_LEFT }
            }
            FS_REST => {
                if f.a == Some("air") {
                    // (in the air from a slam: on landing, a shock wave each way along the floor)
                    let vy = self.sim.body(f.h).vy;
                    if t - f.s0 > 12 && vy > -0.5 && self.is_grounded(f.h, 1.0) {
                        let fy = q.1 + FOES[STONEBACK].r;
                        let w = self.w as f64;
                        let dg = self.dg_mut();
                        let n = dg.n;
                        dg.n += 2;
                        dg.waves.push(Wave { n, x: r2(q.0), y: r2(fy), dir: -1.0, at: t, sp: 9.0, max: r2(f64::max(0.0, q.0 - 1.5)) });
                        dg.waves.push(Wave { n: n + 1, x: r2(q.0), y: r2(fy), dir: 1.0, at: t, sp: 9.0, max: r2(f64::max(0.0, w - 1.5 - q.0)) });
                        let left = f.left.unwrap_or(1.0) - 1.0;
                        self.dg_mut().foes[fi].left = Some(left);
                        if left > 0.0 {
                            self.dg_set_state(fi, FS_WIND, 26.0, Some("slam"));
                        } else {
                            self.dg_set_state(fi, FS_REST, 40.0 * k, Some("slam"));
                        }
                    }
                    return 0;
                }
                if t < f.su {
                    return 0;
                }
                self.dg_set_state(fi, FS_MOVE, 1.0, None);
                let next = t + js_round((70.0 + self.random() * 40.0) * k) as u32;
                self.dg_mut().foes[fi].next = next;
                0
            }
            FS_STUN => {
                if t < f.su {
                    return 0;
                }
                self.dg_set_state(fi, FS_MOVE, 1.0, None);
                self.dg_mut().foes[fi].next = t + js_round(50.0 * k) as u32;
                0
            }
            _ => 0,
        }
    }
    fn dg_drop_rocks(&mut self) {
        let (w, h) = (self.w as f64, self.h as f64);
        let mut xs: Vec<f64> = self.mini_live().into_iter().map(|k| self.mini_pos(k).0).collect();
        let n = 3 + self.dg().phase * 2;
        while xs.len() < n + 1 {
            let r = self.random();
            xs.push(2.0 + r * (w - 4.0));
        }
        let t = self.tick;
        for x0 in xs {
            let x = f64::max(1.6, f64::min(w - 1.6, x0));
            let y0 = 1.5;
            let y1 = y0 + self.dg_reach(x, y0, 0.0, 1.0, 0.45, h);
            let dg = self.dg_mut();
            let n = dg.n;
            dg.n += 1;
            dg.rocks.push(Rock { n, x: r2(x), y0, y1: r2(y1), at: t + ROCK_WARN });
        }
        self.dg_mut().changed = true;
    }
    fn dg_new_phase(&mut self, ph: usize) {
        self.dg_mut().phase = ph;
        for i in 0..self.feats.len() {
            if self.feats[i].kind == FeatKind::Bwall {
                let s = self.dg_wall_solid(self.feats[i].y, self.feats[i].shut_first, ph);
                self.set_feat(i, s as u32, 0);
            }
        }
        if ph == 1 {
            self.system("The platforms shift.", None);
        }
        if ph == 2 {
            if let Some(ar) = self.dg_lay().arena.clone() {
                let t = self.tick;
                self.dg_mut().lava = Some(Lava { y0: ar.lava.0, y1: ar.lava.1, at: t, dur: 5 * 60 });
                self.system("Lava rises. Get up high.", None);
            }
        }
        self.dg_mut().changed = true;
    }
    /// applyInput for a foe on a side-view map: Nimble's sideways sums with no jump (foes never jump)
    /// (no jump state: physics.ts applyInput's gravity path without one; no sticky walls or gravity pieces on a
    /// Dungeon map, as mini_map_ok keeps them off)
    fn dg_foe_input_grav(&mut self, f: &Foe, keys: u32, scale: f64) {
        let (g, gaccel, gmax, nim, damping) = { let gr = self.grav.as_ref().unwrap(); (gr.g, gr.accel, gr.max, gr.nimble, gr.base_damping()) };
        let h = f.h;
        if self.sim.bodies[h as usize].damping != damping {
            self.sim.bodies[h as usize].damping = damping;
            unsafe { crate::tb2::tb_body_set_damping(h, damping as f32, self.phys.angular_damping as f32) };
        }
        let (accel, max) = (gaccel, gmax * scale);
        let (v0x, v0y) = (self.sim.body(h).vx, self.sim.body(h).vy);
        let (mut vx, mut vy) = (v0x, v0y);
        let dx = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
        let dy = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
        let step = accel * crate::sim::DT;
        if !nim && dx != 0.0 && vx * dx < max {
            vx += dx * step;
        }
        let mut ground = false;
        if nim {
            ground = self.is_grounded(h, 1.0);
            let top = NM_RUN * (max / gmax);
            let k = (accel / gaccel).min(1.6).max(0.15);
            let go = (if ground { NM_ACCEL } else { NM_AIR_ACCEL }) * k * crate::sim::DT;
            let halt = (if ground { NM_STOP } else { NM_AIR_STOP }) * k * crate::sim::DT;
            if dx != 0.0 {
                let along = vx * dx;
                if along < 0.0 {
                    vx += dx * (-along).min(halt) + dx * go;
                } else if along < top {
                    vx = dx * top.min(along + go);
                } else {
                    vx = dx * top.max(along - NM_AIR_STOP * crate::sim::DT);
                }
            } else if vx != 0.0 {
                vx -= vx.signum() * vx.abs().min(halt);
            }
        }
        if dy > 0.0 && vy < max * 1.6 {
            vy += step;
        }
        if nim {
            if vy > 0.0 {
                vy += g.abs() * (NM_FALL_MUL - 1.0) * crate::sim::DT;
                if vy > NM_MAX_FALL {
                    vy = NM_MAX_FALL;
                }
            }
            if ground {
                self.sim.set_angular_velocity(h, vx / FOES[f.k].r);
            }
        }
        if vx != v0x || vy != v0y {
            self.sim.set_velocity(h, vx, vy);
        }
    }

    /// result(): co-op, everyone won (place 1) or nobody did; points are gold; how many rooms were cleared
    pub(crate) fn dg_result(&self) -> Value {
        let d = self.dg();
        let won = d.end_info.as_ref().map_or(false, |e| e.won);
        let rooms = d.cleared.iter().filter(|c| **c).count();
        let rows: Vec<Value> = self.mini_playing().into_iter().map(|k| {
            let id = self.players[k].id;
            let mut r = json!({ "id": id });
            if won {
                r["place"] = json!(1);
            }
            r["pts"] = jn(self.dg_hero(id).map_or(0.0, |h| h.g));
            r
        }).collect();
        let mut v = json!({ "k": "mini", "id": self.mini.as_ref().unwrap().id(), "teams": false, "rows": rows });
        if rooms > 0 {
            v["rooms"] = json!(rooms);
        }
        v
    }
    /// rank(): gold first
    pub(crate) fn dg_rank(&self) -> Vec<Vec<u8>> {
        let mut by: Vec<(f64, Vec<u8>)> = vec![];
        for k in self.mini_playing() {
            let id = self.players[k].id;
            let g = self.dg_hero(id).map_or(0.0, |h| h.g);
            match by.iter_mut().find(|x| x.0 == g) {
                Some(x) => x.1.push(id),
                None => by.push((g, vec![id])),
            }
        }
        by.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
        by.into_iter().map(|x| x.1).collect()
    }
}

const DIRS: [(i64, i64); 8] = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)];

/// hazardKnock: at least DG.hazard.knock away from the hazard's centre
fn hazard_knock(vx: f64, vy: f64, bx: f64, by: f64, hx: f64, hy: f64) -> (f64, f64) {
    let (mut nx, mut ny) = (bx - hx, by - hy);
    let mut l = js_hypot(nx, ny);
    if l < 1e-6 {
        nx = -vx;
        ny = -vy;
        l = js_hypot(nx, ny);
        if l < 1e-6 {
            nx = 0.0;
            ny = -1.0;
            l = 1.0;
        }
    }
    nx /= l;
    ny /= l;
    let vn = vx * nx + vy * ny;
    if vn >= HAZ_KNOCK {
        (vx, vy)
    } else {
        (vx + (HAZ_KNOCK - vn) * nx, vy + (HAZ_KNOCK - vn) * ny)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shapes_and_sums() {
        assert_eq!(keys_for(1.0, 0.0), KEY_RIGHT);
        assert_eq!(keys_for(-0.5, 0.5), KEY_LEFT | KEY_DOWN);
        let (x, y) = way_of(KEY_RIGHT | KEY_UP);
        // (as JavaScript: 1 / Math.hypot(1, 1))
        assert_eq!((x, y), (0.7071067811865475, -0.7071067811865475));
        assert_eq!(r2(1.005), 1.0);
        assert!(striking(24) && striking(11) && !striking(10));
        assert_eq!(hazard_knock(0.0, 0.0, 1.0, 0.0, 0.0, 0.0), (8.0, 0.0));
        let r = Rock { n: 1, x: 0.0, y0: 1.5, y1: 10.0, at: 100 };
        assert_eq!(r.at_tick(99), (1.5, false, false));
        assert!(r.at_tick(160).2);
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/dungeon.rs"] pub(crate) mod test_set;
