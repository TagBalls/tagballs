//! Eggball's bots in the Rust brain (scope 2, W5): eggBot.ts statement for statement (eggTarget: where a bot heads;
//! eggBotThrow: when and where the holder passes; eggForm, the bank receivers and the bank-shot search), the egg block
//! of the state message (eggBrain.ts decodeEgg), and the ray casts eggBot.ts makes on the room's world (wallRay,
//! shared/eggball.ts eggThrowStart) on a world of the map's walls and spike posts built here with the room's own Box2D
//! (tb2) calls: the same shapes as the TypeScript copy's walls and posts, so the same hits. eggBot.ts's WeakMap caches
//! (heldAt and lineCache per room; stepCache, bankHold, lineTile and bankLooked per ball) are Books.egg's. Not wired to
//! a room yet (world.rs plays() refuses mode egg); proof: `tb-rooms brain-egg` (egg_check.rs) on the TypeScript's
//! logged calls (tools/brain-egg-dump.ts).
#![allow(clippy::too_many_arguments)]

use super::bot::{Ctx, Role, Target};
use super::bot_fns::{goal_zone_team, solid_at};
use super::consts::{PHYS, TEAM_SPEC};
use super::flags::BOT_FLAGS;
use super::jsnum::{self, cos, hypot, log, sin};
use super::seen::place_vel;
use super::view::{FeatType, ParsedMap};
use super::world::Room;

/// shared/eggball.ts EGG (m(x) = x * 2.5; sameDamping(d) = d / (1 - d / 60))
fn m(x: f64) -> f64 {
    x * 2.5
}
pub(super) fn egg_radius() -> f64 {
    m(0.115)
}
fn egg_damping() -> f64 {
    0.75 / (1.0 - 0.75 / 60.0)
}
const EGG_RESTITUTION: f64 = 0.6;
fn throw_speed() -> f64 {
    m(0.5 / (2.0 * std::f64::consts::PI * 0.115 * 0.115))
}
fn throw_offset() -> f64 {
    m(0.32)
}
pub(super) fn catch_dist() -> f64 {
    m(0.19 + 0.115)
}
fn post_radius() -> f64 {
    m(0.14)
}
const THROWER_SPEED: f64 = 0.5;
const INTERCEPT_TICKS: i64 = 3 * 60;
/// Math.round(1.5 * TICK_RATE)
const BANK_TICKS: f64 = 90.0;
const TICK_RATE: f64 = 60.0;
/// eggBot.ts FORM, BANK, BANK2, BANK_EVERY
const FORM_GOAL: f64 = 2.5;
const FORM_DEPTH_A: f64 = 0.4;
const FORM_DEPTH_B: f64 = 0.65;
const FORM_WIDE_MIN: f64 = 2.0;
const FORM_WIDE_MAX: f64 = 3.5;
const BANK_RANGE: f64 = 16.0;
const BANK_NEAR: f64 = 3.0;
const BANK_EVERY_SET: i64 = 4;
const BANK2_KEEP: i64 = 240;
const BANK2_RANGE: f64 = 60.0;
const BANK2_ANGLES: usize = 48;
const BANK2_REGULAR_EVERY: i64 = 20;
const BANK2_SAFE: f64 = 5.0;
const BANK2_HOLD: i64 = 60;
const BANK2_STEP: f64 = 2.5;
const BANK2_STEP_EVERY: i64 = 8;
const BANK_EVERY: i64 = 12;
/// shared/eggball.ts CAT_WALL, CAT_EGG_POST
const CAT_WALL: u32 = 0x1;
const CAT_EGG_POST: u32 = 0x80;
const CAT_EGG: u32 = 0x20;

/// eggBrain.ts EggWire: the egg as the state message has it (ticks absolute)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EggWire {
    /// 0 play, 1 goal, 2 kickoff
    pub phase: u8,
    pub holder: u8,
    pub thrower: u8,
    pub thrown_at: i64,
    pub until: i64,
    pub kick: u8,
    pub active: bool,
    /// the egg's body (f32 values)
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
}

/// eggBrain.ts decodeEgg, found as botBrainWire.ts decodeState finds it: after the balls and the features, among the
/// blocks (a flag lock, the egg, a disc, the mode's, gravity, items, the rally ball, crates); None: no egg
pub fn egg_block(b: &[u8]) -> Option<EggWire> {
    if b.len() < 15 || b[0] != 1 {
        return None;
    }
    let u16_ = |o: usize| -> Option<usize> { Some(u16::from_le_bytes(b.get(o..o + 2)?.try_into().ok()?) as usize) };
    let u32_ = |o: usize| -> Option<u32> { Some(u32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?)) };
    let tick = u32_(1)? as i64;
    let mut o = 15;
    for _ in 0..b[14] as usize {
        let mask = u32_(o + 32)?;
        o += 42 + 2 * mask.count_ones() as usize;
    }
    let nf = u16_(o)?;
    o += 2 + nf * 7;
    while o < b.len() {
        match b[o] {
            1 => return egg_at(&b[o..], tick),
            6 => o += 3,
            7 => o += 6,
            2 | 5 | 9 => o += 5 + u32_(o + 1)? as usize,
            4 => o += 2 + *b.get(o + 1)? as usize * 5,
            8 => o += 18 + *b.get(o + 17)? as usize * 3,
            _ => break,
        }
    }
    None
}

/// eggBrain.ts decodeEgg on an egg block (`b` from its kind byte) of a state of tick `tick`
pub fn egg_at(b: &[u8], tick: i64) -> Option<EggWire> {
    let i32_ = |o: usize| -> Option<i32> { Some(i32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?)) };
    let f32_ = |o: usize| -> Option<f64> { Some(f32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?) as f64) };
    if b.len() < 30 || b[0] != 1 {
        return None;
    }
    Some(EggWire {
        phase: if b[1] <= 2 { b[1] } else { 0 },
        holder: b[2],
        thrower: b[3],
        thrown_at: tick + i32_(4)? as i64,
        until: tick + i32_(8)? as i64,
        kick: b[12],
        active: b[13] & 1 != 0,
        x: f32_(14)?,
        y: f32_(18)?,
        vx: f32_(22)?,
        vy: f32_(26)?,
    })
}

/// Eggball's second half (the room's egg.rs egg_half_time; the egg block's byte 13, bit 2): while it's on the map's
/// scoreIn is turned the other way, so every reader of goal_zone_team and the home zone scores in the switched zone
pub fn egg_sides(room: &mut Room, b: &[u8]) {
    let sw = b.len() >= 30 && b[0] == 1 && b[13] & 2 != 0;
    if sw == room.egg_sw {
        return;
    }
    room.egg_sw = sw;
    let own = room.map.def["scoreIn"].as_str() == Some("own");
    room.map.def["scoreIn"] = if own { serde_json::Value::Null } else { serde_json::json!("own") };
}

pub fn egg_map_ok(def: &serde_json::Value) -> bool {
    if def["layers"].as_array().map_or(true, |l| l.is_empty()) && objs_world(def) {
        let mut d = def.clone();
        let props = crate::room::contraptions::read_contraptions(def).is_ok_and(|l| l.iter().all(|c| c.kind == "crate")) && super::s2_mini_props::flag_ok(def);
        if let Some(o) = d.as_object_mut() {
            if props {
                o.remove("contraptions");
            }
            if let Some(a) = o.get_mut("objects").and_then(|a| a.as_array_mut()) {
                a.retain(|x| !x["kind"].as_str().is_some_and(|k| super::map::OBJ_KINDS.contains(&k) || matches!(k, "item" | "anvil" | "block")));
            }
        }
        if !objs_world(&d) {
            return egg_map_ok(&d);
        }
    }
    let some = |k: &str| match &def[k] {
        serde_json::Value::Null => false,
        serde_json::Value::Array(a) => !a.is_empty(),
        serde_json::Value::Object(o) => !o.is_empty(),
        serde_json::Value::Bool(b) => *b,
        _ => true,
    };
    let balls = def["objects"].as_array().is_some_and(|a| a.iter().all(|o| o["kind"].as_str() == Some("ball")));
    def["mode"].as_str() == Some("egg") && def["gravity"].as_f64().unwrap_or(0.0) == 0.0 && !["shapes", "drawn", "objects", "terrain", "contraptions", "props", "balls"].iter().any(|k| some(k) && !(*k == "objects" && balls))
}

/// a map whose EggWalls is a Rust room's world of it (EggWalls::new): of layers, or objs_world's
pub fn room_walls(def: &serde_json::Value) -> bool {
    def["layers"].as_array().is_some_and(|l| !l.is_empty()) || objs_world(def)
}

/// a top-down map of one floor whose EggWalls is a Rust room's world: free objects past map balls,
/// or contraptions
fn objs_world(def: &serde_json::Value) -> bool {
    // (brain-ports-d-03f, -03h: and wall pieces, drawn walls, smooth terrain, and a side-view map's loop, rail and kicker
    // tiles, which pieces.ts and createWorld build as walls the traced loops lack; no map the gate played had them)
    let some = |v: &serde_json::Value| v.as_object().is_some_and(|o| !o.is_empty()) || v.as_array().is_some_and(|a| !a.is_empty());
    let pieces = (def["gravity"].as_f64().unwrap_or(0.0) != 0.0 || def["mini"].as_str() == Some("hoops")) && std::iter::once(def).chain(def["layers"].as_array().into_iter().flatten()).any(|v| v["tiles"].as_array().into_iter().flatten().any(|r| r.as_str().is_some_and(|t| t.contains(['q', 's', '/', ',']))));
    // (brain-ports-d-03d: and an Eggball or Frisbee map's hazard tiles (a laser's emitter, a crusher's, a trap's): the
    // copy's world has their bodies as createWorld builds them)
    let haz = matches!(def["mode"].as_str(), Some("egg" | "disc")) && std::iter::once(def).chain(def["layers"].as_array().into_iter().flatten()).any(|v| v["tiles"].as_array().into_iter().flatten().any(|r| r.as_str().is_some_and(|t| t.chars().any(|c| matches!(c, '¦' | '¨' | '¤' | '¬' | '÷' | '£' | '¢' | '¥' | '¡' | '¿' | '©')))));
    // (brain-ports-e-s1: and an Eggball or Frisbee top-down map's cannon and ball pit tiles: the copy's world has the
    // cannons' bodies and the pits' balls as createWorld builds them)
    let pit = matches!(def["mode"].as_str(), Some("egg" | "disc")) && def["gravity"].as_f64().unwrap_or(0.0) == 0.0 && std::iter::once(def).chain(def["layers"].as_array().into_iter().flatten()).any(|v| v["tiles"].as_array().into_iter().flatten().any(|r| r.as_str().is_some_and(|t| t.contains(['V', '°']))));
    pit || def["objects"].as_array().is_some_and(|a| a.iter().any(|o| o["kind"].as_str() != Some("ball"))) || def["contraptions"].as_array().is_some_and(|a| !a.is_empty()) || some(&def["shapes"]) || some(&def["drawn"]) || some(&def["terrain"]) || pieces || haz
}

/// the map's walls and spike posts in a world of their own (Box2D, tb2), for the ray casts
pub struct EggWalls {
    w: i32,
    posts: Vec<i32>,
    /// a multi-layer map (brain-last): a Rust room on it, never stepped, whose world holds every floor's walls as the
    /// copy's does (eggBot.ts wallRay and eggThrowStart cast by category, with no floor's mask); `w` is its world
    room: Option<super::s2_mini_e::OwnRoom>,
}
impl Drop for EggWalls {
    fn drop(&mut self) {
        if self.room.is_none() {
            unsafe { crate::tb2::tb_world_destroy(self.w) };
        }
    }
}
impl EggWalls {
    /// the walls as Room::build makes them (the traced loops as capsules on one static body), then a post on every
    /// spike on the ground as egg.rs create / shared/eggball.ts addEggPosts make them
    fn new(room: &Room) -> EggWalls {
        let m = &room.map;
        if m.is_layered() || objs_world(&m.def) {
            let r = super::s2_mini_e::walls_of(room);
            let posts = r.eggs.egg.as_ref().map_or(vec![], |e| e.post_shapes().to_vec());
            return EggWalls { w: r.sim.w, posts, room: Some(r) };
        }
        let w = unsafe {
            crate::tb2::tb_set_length_units(2.5);
            crate::tb2::tb_world_create(0.0, 0.0, 30.0, 10.0, 3.0, 1.0, 400.0, 1, 0)
        };
        let (fr, rest) = (PHYS.wall_friction, PHYS.wall_restitution);
        let (calls, _) = crate::world::wall_calls_f(w as f64, 0.0, &m.loops, fr, rest);
        let off = crate::room::shell::shell_of(&m.def).is_some();
        let mut body = -1;
        for c in calls.iter().filter(|_| !off) {
            let a = &c.a;
            unsafe {
                match c.name {
                    "tb_body_create" => body = crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1),
                    "tb_def" => crate::tb2::tb_def(a[0] as f32, a[1] as f32, a[2] as f32, a[3] as i32, a[4] as i32, a[5] as i32, a[6] as i32),
                    "tb_shape_capsule" => {
                        crate::tb2::tb_shape_capsule(body, a[1] as f32, a[2] as f32, a[3] as f32, a[4] as f32, a[5] as f32);
                    }
                    _ => {}
                }
            }
        }
        // (the one-way tiles' edges, a body of their own, walls to the egg's ray: Room::build, oneway.rs; a diagonal
        // one's first, then the straight runs')
        let (ow_diag, ow_runs) = crate::room::oneway::tile_edges(&m.grid);
        if !off && (!ow_diag.is_empty() || !ow_runs.is_empty()) {
            unsafe {
                let ob = crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
                for (a, b, _, _, _) in ow_diag.into_iter().chain(ow_runs) {
                    crate::tb2::tb_def(0.0, fr as f32, rest as f32, 1, 65535, 0, 0);
                    crate::tb2::tb_shape_capsule(ob, a.0 as f32, a.1 as f32, b.0 as f32, b.1 as f32, crate::world::SKIN as f32);
                }
            }
        }
        // (button walls and timed doors: physics.ts buildBodies' feature loop, in feature order: a button wall a static
        // body of its own, on (setActive) only if shut first; a door the static body of its phase, made at its first
        // door; a one-tile Box each (CAT_WALL); then setDoors(ex, 0). The brain's copy is never stepped, so both stay
        // as built: a 'd' button wall and a 'T' door (shut first) are walls to the egg's ray, a 'D' button wall and a
        // 't' door (open first) never there, whatever the room's clock or buttons)
        let mut door_bodies: [Option<i32>; 2] = [None, None];
        for f in &m.features {
            if off || !matches!(f.kind, FeatType::Door | FeatType::Bwall) || f.layer.is_some_and(|l| l != 0) {
                continue;
            }
            let pts = crate::room::bwalls::box_pts(0.5, 0.5, f.cx, f.cy);
            unsafe {
                let b = if f.kind == FeatType::Bwall {
                    crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1)
                } else {
                    let ph = if f.phase.unwrap_or(0.0) != 0.0 { 1 } else { 0 };
                    *door_bodies[ph].get_or_insert_with(|| crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1))
                };
                crate::tb2::tb_def(0.0, fr as f32, rest as f32, CAT_WALL as i32, 65535, 0, 0);
                crate::room::bwalls::polygon(b, &pts);
                if f.kind == FeatType::Bwall && !f.shut_first.unwrap_or(false) {
                    crate::tb2::tb_body_enable(b, 0);
                }
            }
        }
        for (ph, b) in door_bodies.iter().enumerate() {
            if let Some(b) = b {
                if crate::room::doors::open_at(0, ph as u8) {
                    unsafe { crate::tb2::tb_body_enable(*b, 0) };
                }
            }
        }
        let mut posts = vec![];
        for f in &m.features {
            if f.kind != FeatType::Spike || f.hole || f.layer.is_some_and(|l| l != 0) {
                continue;
            }
            unsafe {
                let ph = crate::tb2::tb_body_create(w, 0, f.cx as f32, f.cy as f32, 0.0, 0.0, 0.0, 1.0, 1);
                crate::tb2::tb_def(0.0, 0.5, 0.2, CAT_EGG_POST as i32, CAT_EGG as i32, 0, 0);
                posts.push(crate::tb2::tb_shape_circle(ph, 0.0, 0.0, post_radius() as f32));
            }
        }
        EggWalls { w, posts, room: None }
    }
    /// a ray from p1 to p2: its hits on shapes of these categories, in the order the module reports them, each one
    /// clipping the ray (planck's rayCast callback returning the fraction; the rest passed through, -1)
    fn ray(&self, p1: (f64, f64), p2: (f64, f64), mask: u32) -> Vec<(f64, f64, f64, f64, f64)> {
        self.ray_s(p1, p2, mask).into_iter().map(|h| (h.0, h.1, h.2, h.3, h.4)).collect()
    }
    /// as ray, with each hit's shape
    fn ray_s(&self, p1: (f64, f64), p2: (f64, f64), mask: u32) -> Vec<(f64, f64, f64, f64, f64, i32)> {
        let sim: *const crate::sim::Sim = self.room.as_ref().map_or(std::ptr::null(), |r| &r.sim as *const _);
        let mut r = Ray { posts: &self.posts, mask, hits: vec![], sim };
        let was = crate::tb2::hooks_now();
        let me: *mut Ray = &mut r;
        crate::tb2::set_hooks(me as *mut dyn crate::tb2::Hooks);
        unsafe { crate::tb2::tb_world_raycast(self.w, p1.0 as f32, p1.1 as f32, (p2.0 - p1.0) as f32, (p2.1 - p1.1) as f32, -1, -1) };
        let hits = unsafe { std::mem::take(&mut (*me).hits) };
        crate::tb2::hooks_put(was);
        crate::tb2::rethrow();
        hits
    }
}
struct Ray {
    posts: *const Vec<i32>,
    mask: u32,
    hits: Vec<(f64, f64, f64, f64, f64, i32)>,
    /// the room's sim on a multi-layer map (null: EggWalls' own world, every shape a wall or a post)
    sim: *const crate::sim::Sim,
}
impl crate::tb2::Hooks for Ray {
    fn presolve(&mut self, _w: i32, _a: i32, _b: i32) -> i32 {
        crate::tb2::PS_ENABLE
    }
    fn precont(&mut self, _w: i32, _a: i32, _b: i32, _px: f32, _py: f32, _nx: f32, _ny: f32) -> bool {
        true
    }
    fn ray(&mut self, s: i32, px: f32, py: f32, nx: f32, ny: f32, fr: f32) -> f32 {
        let cat = if unsafe { &*self.posts }.contains(&s) {
            CAT_EGG_POST
        } else if self.sim.is_null() || unsafe { &*self.sim }.cat_wall(s) {
            CAT_WALL
        } else {
            0
        };
        if cat & self.mask == 0 {
            return -1.0;
        }
        self.hits.push((fr as f64, px as f64, py as f64, nx as f64, ny as f64, s));
        fr
    }
    fn query(&mut self, _s: i32) -> bool {
        true
    }
}

/// eggBot.ts's caches (WeakMaps keyed by the room or by a ball; a ball's by its id here) and the egg the last state
/// carried
#[derive(Default)]
pub struct EggBooks {
    pub egg: Option<EggWire>,
    /// heldAt: the tick it was noted, and when each team (0, 1, 2) last held the egg in play
    pub held: Option<(i64, [f64; 3])>,
    /// lineCache: tick, holder id, the cells (a Set: insertion order)
    pub lines: Option<(i64, u8, Vec<i64>)>,
    /// stepCache: tick, the step
    pub step: Vec<(u8, (i64, Option<(f64, f64)>))>,
    /// bankHold: at, last
    pub hold: Vec<(u8, (i64, i64))>,
    /// lineTile
    pub tile: Vec<(u8, i64)>,
    /// bankLooked
    pub looked: Vec<(u8, i64)>,
    walls: Option<EggWalls>,
}
fn get<T: Copy>(v: &[(u8, T)], id: u8) -> Option<T> {
    v.iter().find(|e| e.0 == id).map(|e| e.1)
}
fn put<T>(v: &mut Vec<(u8, T)>, id: u8, x: T) {
    match v.iter_mut().find(|e| e.0 == id) {
        Some(e) => e.1 = x,
        None => v.push((id, x)),
    }
}

/// which branches the checks reached (egg_check.rs prints them)
pub static COVER: [std::sync::atomic::AtomicU64; 22] = [const { std::sync::atomic::AtomicU64::new(0) }; 22];
pub const COVER_NAMES: [&str; 22] = [
    "after a goal", "holder steps for a bank line", "holder to goal", "posted receiver (their egg)", "formation role",
    "defender waits (their egg)", "chase their holder", "defender blocks (our egg)", "bank receiver to a bounce tile",
    "bank receiver to the zone", "spread ahead (our egg)", "loose: go for it", "loose: posted receiver",
    "loose: defender", "loose: cover", "throw: bank shot", "throw: held for a bank shot", "throw: sure pass",
    "throw: pressed pass", "throw: none", "throw start against a post", "bank line cells found",
];
#[inline]
fn cov(i: usize) {
    COVER[i].fetch_add(1, std::sync::atomic::Ordering::Relaxed);
}

type Pt = (f64, f64);
fn walls<'a>(cx: &'a mut Ctx) -> &'a EggWalls {
    let room = &*cx.room;
    let w = cx.books.egg.walls.get_or_insert_with(|| EggWalls::new(room));
    if let (Some(r), Some(last)) = (w.room.as_mut(), cx.books.s2.props.last()) {
        for e in last["g"].as_array().into_iter().flatten() {
            let Some(i) = e[0].as_f64() else { continue };
            let glass = r.ct.as_ref().and_then(|c| c.list.get(i as usize)).is_some_and(|lv| lv.fam == crate::room::contraptions::Fam::Glass && lv.body >= 0);
            if glass {
                r.ct_set_active(i as usize, e[1].as_f64().map_or(true, |u| u == 0.0 || u.is_nan()));
            }
        }
    }
    w
}
/// eggBot.ts wallRay: the first wall (CAT_WALL) a line from (x, y) along d meets within len: (x, y, nx, ny)
fn wall_ray(cx: &mut Ctx, x: f64, y: f64, d: Pt, len: f64) -> Option<(f64, f64, f64, f64)> {
    walls(cx).ray((x, y), (x + d.0 * len, y + d.1 * len), CAT_WALL).last().map(|h| (h.1, h.2, h.3, h.4))
}
/// shared/eggball.ts eggThrowStart (the egg, not a disc): just in front of the thrower; against a wall or post, at its face
pub(super) fn egg_throw_start(cx: &mut Ctx, c: Pt, d: Pt) -> Pt {
    let mut reach = throw_offset();
    let len = throw_offset() + egg_radius();
    let posts = walls(cx).posts.clone();
    for h in walls(cx).ray_s(c, (c.0 + d.0 * len, c.1 + d.1 * len), CAT_WALL | CAT_EGG_POST) {
        if posts.contains(&h.5) {
            cov(20);
        }
        reach = jsnum::min(reach, jsnum::max(0.0, h.0 * len - egg_radius() - 0.02));
    }
    (c.0 + d.0 * reach, c.1 + d.1 * reach)
}

/// eggBot.ts zones: the end zone tiles of one color (feature indices, map order)
pub fn zones(m: &ParsedMap, team: u8) -> Vec<usize> {
    m.features.iter().filter(|f| f.kind == FeatType::Endzone && f.team == team).map(|f| f.i).collect()
}
/// eggBot.ts goalOf: the middle of the end zone a team scores in
pub fn goal_of(room: &Room, team: u8) -> Pt {
    let m = &room.map;
    let zs = zones(m, goal_zone_team(m, team));
    let n = if zs.is_empty() { 1.0 } else { zs.len() as f64 };
    (zs.iter().fold(0.0, |a, &f| a + m.features[f].cx) / n, zs.iter().fold(0.0, |a, &f| a + m.features[f].cy) / n)
}
fn other(team: u8) -> u8 {
    if team == 1 {
        2
    } else {
        1
    }
}
/// eggBot.ts homeOf
pub fn home_of(room: &Room, team: u8) -> Pt {
    goal_of(room, other(team))
}
/// eggBot.ts goalTarget: the nearest goal tile, leaning toward the middle of the zone
fn goal_target(room: &Room, team: u8, pos: Pt) -> Pt {
    let m = &room.map;
    let zs = zones(m, goal_zone_team(m, team));
    let mid = goal_of(room, team);
    let mut best: Option<usize> = None;
    let mut bd = f64::INFINITY;
    for &fi in &zs {
        let f = &m.features[fi];
        let d = hypot(f.cx - pos.0, f.cy - pos.1) + hypot(f.cx - mid.0, f.cy - mid.1) * 0.5;
        if d < bd {
            bd = d;
            best = Some(fi);
        }
    }
    best.map_or(mid, |fi| (m.features[fi].cx, m.features[fi].cy))
}
/// eggBot.ts floorNear: the nearest open floor to a point
pub fn floor_near(m: &ParsedMap, p: Pt) -> Pt {
    let x = jsnum::max(1.5, jsnum::min(m.w as f64 - 1.5, p.0));
    let y = jsnum::max(1.5, jsnum::min(m.h as f64 - 1.5, p.1));
    if !solid_at(m, x, y) {
        return (x, y);
    }
    for r in 1..6i32 {
        for dy in -r..=r {
            for dx in -r..=r {
                if dx.abs().max(dy.abs()) != r {
                    continue;
                }
                if !solid_at(m, x + dx as f64, y + dy as f64) {
                    return ((x + dx as f64).floor() + 0.5, (y + dy as f64).floor() + 0.5);
                }
            }
        }
    }
    (x, y)
}
/// eggBot.ts clearLine: no wall on the line, the egg's width either side
pub fn clear_line(m: &ParsedMap, a: Pt, b: Pt) -> bool {
    let d = hypot(b.0 - a.0, b.1 - a.1);
    let n = (d / 0.25).ceil();
    let dl = if d == 0.0 || d.is_nan() { 1.0 } else { d };
    let (nx, ny) = (-(b.1 - a.1) / dl, (b.0 - a.0) / dl);
    let r = egg_radius();
    let mut i = 1.0;
    while i < n {
        let (x, y) = (a.0 + ((b.0 - a.0) * i) / n, a.1 + ((b.1 - a.1) * i) / n);
        if solid_at(m, x, y) || solid_at(m, x + nx * r, y + ny * r) || solid_at(m, x - nx * r, y - ny * r) {
            return false;
        }
        i += 1.0;
    }
    true
}
/// eggBot.ts live: the balls in play (alive, a body, not a spectator), room order
fn live(room: &Room) -> Vec<usize> {
    (0..room.players.len()).filter(|&i| room.players[i].alive && room.players[i].body.is_some() && room.players[i].team as i64 != TEAM_SPEC).collect()
}
/// eggBot.ts eggPos: where a ball will be `lead` seconds on, by its seen speed
fn egg_pos(cx: &mut Ctx, p: usize, lead: f64) -> Pt {
    let b = cx.room.players[p].body.as_ref().unwrap();
    let (bx, by) = (b.x, b.y);
    let v = place_vel(cx, p);
    (bx + v.0 * lead, by + v.1 * lead)
}
fn id_of(room: &Room, p: usize) -> u8 {
    room.players[p].id
}

#[derive(Clone, Copy, PartialEq)]
enum FormRole {
    Press,
    Goal,
    Mark,
    CoverA,
    CoverB,
    Press2,
}
const FORM_ORDER: [FormRole; 6] = [FormRole::Press, FormRole::Goal, FormRole::Mark, FormRole::CoverA, FormRole::CoverB, FormRole::Press2];

/// a target as eggTarget answers ({x, y, slow?}): a new object
fn tg(cx: &mut Ctx, p: Pt, slow: bool) -> Target {
    Target { x: p.0, y: p.1, slow, uid: cx.books.uid(), ..Target::default() }
}

/// eggBot.ts eggForm: while their team holds the egg, our balls take the formation's roles in order
fn egg_form(cx: &mut Ctx, me: usize, holder: usize, hp: Pt, mates: &[usize], enemies: &[usize], home: Pt) -> Option<Target> {
    let room = cx.room;
    let m = &room.map;
    if mates.len() < 2 {
        return None;
    }
    let (lx, ly) = (home.0 - hp.0, home.1 - hp.1);
    let l0 = hypot(lx, ly);
    let ll = if l0 == 0.0 || l0.is_nan() { 1.0 } else { l0 };
    let (ux, uy) = (lx / ll, ly / ll);
    let mut left: Vec<usize> = mates.to_vec();
    let my_pos = egg_pos(cx, me, 0.0);
    for r in FORM_ORDER {
        if left.is_empty() {
            break;
        }
        let sp: Option<Pt> = match r {
            FormRole::Press | FormRole::Press2 => Some(hp),
            FormRole::Goal => {
                let k = jsnum::min(FORM_GOAL, ll * 0.3);
                Some(floor_near(m, (home.0 - ux * k, home.1 - uy * k)))
            }
            FormRole::Mark => 'mark: {
                let mut rr: Option<usize> = None;
                let mut rd = f64::INFINITY;
                if BOT_FLAGS.eggbank {
                    let ours = zones(m, goal_zone_team(m, room.players[holder].team));
                    for &e in enemies {
                        if e == holder {
                            continue;
                        }
                        let q = egg_pos(cx, e, 0.0);
                        if ours.iter().any(|&z| q.0.floor() == m.features[z].x as f64 && q.1.floor() == m.features[z].y as f64) && rr.map_or(true, |r0| id_of(room, e) < id_of(room, r0)) {
                            rr = Some(e);
                        }
                    }
                    if let Some(r0) = rr {
                        let q = egg_pos(cx, r0, 0.2);
                        break 'mark Some(floor_near(m, (q.0 + (hp.0 - q.0) * 0.25, q.1 + (hp.1 - q.1) * 0.25)));
                    }
                }
                for &e in enemies {
                    if e == holder {
                        continue;
                    }
                    let q = egg_pos(cx, e, 0.0);
                    if hypot(q.0 - hp.0, q.1 - hp.1) > 16.0 {
                        continue;
                    }
                    let d = hypot(q.0 - home.0, q.1 - home.1);
                    if d < rd || (d == rd && (id_of(room, e) as f64) < rr.map_or(f64::INFINITY, |r0| id_of(room, r0) as f64)) {
                        rd = d;
                        rr = Some(e);
                    }
                }
                match rr {
                    None => None,
                    Some(r0) => {
                        let q = egg_pos(cx, r0, 0.2);
                        Some(floor_near(m, (q.0 + (hp.0 - q.0) * 0.3, q.1 + (hp.1 - q.1) * 0.3)))
                    }
                }
            }
            FormRole::CoverA | FormRole::CoverB => {
                let (f, side) = if r == FormRole::CoverA { (FORM_DEPTH_A, 1.0) } else { (FORM_DEPTH_B, -1.0) };
                let w = jsnum::max(FORM_WIDE_MIN, jsnum::min(FORM_WIDE_MAX, ll * 0.25));
                Some(floor_near(m, (hp.0 + ux * ll * f - uy * side * w, hp.1 + uy * ll * f + ux * side * w)))
            }
        };
        let Some(sp) = sp else { continue };
        let (mut bi, mut bd) = (0usize, f64::INFINITY);
        for i in 0..left.len() {
            let q = egg_pos(cx, left[i], 0.0);
            let d = hypot(q.0 - sp.0, q.1 - sp.1);
            if d < bd || (d == bd && id_of(room, left[i]) < id_of(room, left[bi])) {
                bd = d;
                bi = i;
            }
        }
        if left[bi] == me {
            return Some(if r == FormRole::Press || r == FormRole::Press2 { tg(cx, hp, false) } else { tg(cx, sp, hypot(sp.0 - my_pos.0, sp.1 - my_pos.1) < 1.5) });
        }
        left.remove(bi);
    }
    None
}

/// eggBot.ts lastHeld: when a team last held the egg in play, noted once a tick per room
fn last_held(cx: &mut Ctx, team: u8) -> f64 {
    let room = cx.room;
    let tick = room.tick;
    let egg = cx.books.egg.egg;
    let h = cx.books.egg.held.get_or_insert((-1, [-1e9, -1e9, -1e9]));
    if h.0 != tick {
        h.0 = tick;
        if let Some(st) = egg {
            if st.holder != 0 {
                if let Some(p) = room.player(st.holder) {
                    if st.phase == 0 && (p.team == 1 || p.team == 2) {
                        h.1[p.team as usize] = tick as f64;
                    }
                }
            }
        }
    }
    h.1.get(team as usize).copied().unwrap_or(-1e9)
}
/// eggBot.ts postedReceiver: our receiver posted in the zone a while after we held the egg
fn posted_receiver(cx: &mut Ctx, team: u8, mates: &[usize], goal: Pt, roles: &dyn Fn(u8) -> Option<Role>) -> Option<usize> {
    if mates.len() < 3 || (cx.room.tick as f64 - last_held(cx, team)) > BANK2_KEEP as f64 {
        return None;
    }
    let holder = cx.books.egg.egg.map(|e| e.holder);
    let mut best: Option<usize> = None;
    let mut bd = f64::INFINITY;
    for &p in mates {
        let id = id_of(cx.room, p);
        if Some(id) == holder || roles(id).map_or(true, |r| r == Role::Defense) {
            continue;
        }
        let q = egg_pos(cx, p, 0.0);
        let d = hypot(goal.0 - q.0, goal.1 - q.1);
        if d < bd || (d == bd && (id as f64) < best.map_or(f64::INFINITY, |b| id_of(cx.room, b) as f64)) {
            bd = d;
            best = Some(p);
        }
    }
    best
}
/// eggBot.ts bankReceiver
fn bank_receiver(cx: &mut Ctx, holder: usize, mates: &[usize], goal: Pt, roles: &dyn Fn(u8) -> Option<Role>) -> Option<usize> {
    if mates.len() < 3 || cx.room.players[holder].body.is_none() {
        return None;
    }
    let hq = egg_pos(cx, holder, 0.0);
    let hd = hypot(goal.0 - hq.0, goal.1 - hq.1);
    if hd > (if BOT_FLAGS.bankline { BANK2_RANGE } else { BANK_RANGE }) || hd < BANK_NEAR {
        return None;
    }
    let mut best: Option<usize> = None;
    let mut bd = f64::INFINITY;
    for &p in mates {
        let id = id_of(cx.room, p);
        if p == holder || roles(id).map_or(true, |r| r == Role::Defense) {
            continue;
        }
        let q = egg_pos(cx, p, 0.0);
        let d = hypot(goal.0 - q.0, goal.1 - q.1);
        if d < bd || (d == bd && (id as f64) < best.map_or(f64::INFINITY, |b| id_of(cx.room, b) as f64)) {
            bd = d;
            best = Some(p);
        }
    }
    best
}
/// eggBot.ts bankSpot: the receiver's tile of our scoring zone
fn bank_spot(cx: &mut Ctx, me: usize) -> Pt {
    let room = cx.room;
    let m = &room.map;
    let team = room.players[me].team;
    let zs = zones(m, goal_zone_team(m, team));
    let q = egg_pos(cx, me, 0.0);
    let mid = goal_of(room, team);
    let mut best: Option<usize> = None;
    let mut bd = f64::INFINITY;
    for &fi in &zs {
        let f = &m.features[fi];
        let d = hypot(f.cx - q.0, f.cy - q.1) + hypot(f.cx - mid.0, f.cy - mid.1) * 0.3;
        if d < bd {
            bd = d;
            best = Some(fi);
        }
    }
    best.map_or(mid, |fi| (m.features[fi].cx, m.features[fi].cy))
}
/// eggBot.ts bankLines: bankLinesFrom the holder, kept for the tick
fn bank_lines(cx: &mut Ctx, holder: usize) -> Vec<i64> {
    let (tick, id) = (cx.room.tick, id_of(cx.room, holder));
    if let Some(c) = &cx.books.egg.lines {
        if c.0 == tick && c.1 == id {
            return c.2.clone();
        }
    }
    let b = cx.room.players[holder].body.as_ref().unwrap();
    let from = (b.x, b.y);
    let cells = bank_lines_from(cx, cx.room.players[holder].team, from);
    if !cells.is_empty() {
        cov(21);
    }
    cx.books.egg.lines = Some((tick, id, cells.clone()));
    cells
}
/// eggBot.ts flyTime: seconds for the egg to cover d tiles from v tiles/s
fn fly_time(v: f64, d: f64) -> f64 {
    let k = egg_damping();
    if k * d >= v {
        f64::INFINITY
    } else {
        -log(1.0 - (k * d) / v) / k
    }
}
/// eggBot.ts bankLinesFrom: the tiles of a team's scoring zone a bank shot from `from` reaches inside the window
fn bank_lines_from(cx: &mut Ctx, team: u8, from: Pt) -> Vec<i64> {
    let room = cx.room;
    let m = &room.map;
    let w = m.w as i64;
    let zone: Vec<i64> = zones(m, goal_zone_team(m, team)).iter().map(|&f| m.features[f].y as i64 * w + m.features[f].x as i64).collect();
    let mut cells: Vec<i64> = vec![];
    let window = BANK_TICKS / TICK_RATE - 0.15;
    for i in 0..BANK2_ANGLES {
        let a = (i as f64 / BANK2_ANGLES as f64) * std::f64::consts::PI * 2.0;
        let d = (cos(a), sin(a));
        let (sx, sy) = egg_throw_start(cx, from, d);
        let Some(hit) = wall_ray(cx, sx, sy, d, 16.0) else { continue };
        let dn = d.0 * hit.2 + d.1 * hit.3;
        if dn > -0.3 {
            continue;
        }
        let back = egg_radius() / -dn;
        let b = (hit.0 - d.0 * back, hit.1 - d.1 * back);
        let d1 = hypot(b.0 - sx, b.1 - sy);
        let t1 = fly_time(throw_speed(), d1);
        if !(t1 < 1.6) {
            continue;
        }
        let v1 = throw_speed() - egg_damping() * d1;
        if v1 * -dn < 2.0 {
            continue;
        }
        let (ox, oy) = (d.0 - (1.0 + EGG_RESTITUTION) * dn * hit.2, d.1 - (1.0 + EGG_RESTITUTION) * dn * hit.3);
        let os = hypot(ox, oy);
        let u = (ox / os, oy / os);
        let wall = wall_ray(cx, b.0, b.1, u, 20.0);
        let max_s = wall.map_or(20.0, |h| hypot(h.0 - b.0, h.1 - b.1) - 0.3);
        let mut sd = 0.5;
        while sd < max_s {
            if !(t1 + fly_time(v1 * os, sd) < window) {
                break;
            }
            let k = (b.1 + u.1 * sd).floor() as i64 * w + (b.0 + u.0 * sd).floor() as i64;
            if zone.contains(&k) && !cells.contains(&k) {
                cells.push(k);
            }
            sd += 0.5;
        }
    }
    cells
}
/// eggBot.ts bankStep: our holder with one of ours in the zone and nobody close: a step to the side that opens a bank
/// line to them
fn bank_step(cx: &mut Ctx, me: usize, pos: Pt, mates: &[usize], enemies: &[usize], goal: Pt) -> Option<Pt> {
    let room = cx.room;
    let m = &room.map;
    if hypot(goal.0 - pos.0, goal.1 - pos.1) < 6.0 {
        return None;
    }
    for &e in enemies {
        let q = egg_pos(cx, e, 0.0);
        if hypot(q.0 - pos.0, q.1 - pos.1) < BANK2_SAFE {
            return None;
        }
    }
    let team = room.players[me].team;
    let w = m.w as i64;
    let zs = zones(m, goal_zone_team(m, team));
    let mut rk = -1i64;
    for &p in mates {
        if p == me {
            continue;
        }
        let q = egg_pos(cx, p, 0.0);
        let k = q.1.floor() as i64 * w + q.0.floor() as i64;
        if zs.iter().any(|&f| m.features[f].y as i64 * w + m.features[f].x as i64 == k) && (rk < 0 || k < rk) {
            rk = k;
        }
    }
    if rk < 0 {
        return None;
    }
    let id = id_of(room, me);
    if let Some(c) = get(&cx.books.egg.step, id) {
        if room.tick - c.0 < BANK2_STEP_EVERY {
            return c.1;
        }
    }
    let mut to: Option<Pt> = None;
    if !bank_lines_from(cx, team, pos).contains(&rk) {
        let (gx, gy) = (goal.0 - pos.0, goal.1 - pos.1);
        let g0 = hypot(gx, gy);
        let gl = if g0 == 0.0 || g0.is_nan() { 1.0 } else { g0 };
        for sg in [1.0, -1.0] {
            let p = (pos.0 - (gy / gl) * sg * BANK2_STEP, pos.1 + (gx / gl) * sg * BANK2_STEP);
            if solid_at(m, p.0, p.1) || !clear_line(m, pos, p) {
                continue;
            }
            if bank_lines_from(cx, team, p).contains(&rk) {
                to = Some(p);
                break;
            }
        }
    }
    put(&mut cx.books.egg.step, id, (room.tick, to));
    to
}
/// eggBot.ts bankLineSpot: the tile of the zone a bounce from the holder reaches, nearest us (kept while it still does)
fn bank_line_spot(cx: &mut Ctx, holder: usize, me: usize) -> Option<Pt> {
    let cells = bank_lines(cx, holder);
    if cells.is_empty() {
        return None;
    }
    let q = egg_pos(cx, me, 0.0);
    let w = cx.room.map.w as i64;
    let id = id_of(cx.room, me);
    if let Some(kept) = get(&cx.books.egg.tile, id) {
        if cells.contains(&kept) {
            return Some(((kept % w) as f64 + 0.5, (kept / w) as f64 + 0.5));
        }
    }
    let (mut best, mut bd) = (-1i64, f64::INFINITY);
    for &k in &cells {
        let (x, y) = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
        let d = hypot(x - q.0, y - q.1);
        if d < bd || (d == bd && k < best) {
            bd = d;
            best = k;
        }
    }
    put(&mut cx.books.egg.tile, id, best);
    Some(((best % w) as f64 + 0.5, (best / w) as f64 + 0.5))
}

/// eggBot.ts eggTarget: where a bot heads in Eggball (None: hold still). `roles`: each ball's bot role by id (None:
/// a person); `role`: this bot's
pub fn egg_target(cx: &mut Ctx, me: usize, role: Role, roles: &dyn Fn(u8) -> Option<Role>) -> Option<Target> {
    let st = cx.books.egg.egg?;
    let room = cx.room;
    room.players[me].body.as_ref()?;
    let m = &room.map;
    let team = room.players[me].team;
    let pos = egg_pos(cx, me, 0.0);
    let everyone = live(room);
    let mates: Vec<usize> = everyone.iter().copied().filter(|&p| room.players[p].team == team).collect();
    let enemies: Vec<usize> = everyone.iter().copied().filter(|&p| room.players[p].team != team).collect();
    let (goal, home) = (goal_of(room, team), home_of(room, team));
    if st.phase == 1 {
        cov(0);
        let f = floor_near(m, ((home.0 * 2.0 + goal.0) / 3.0, pos.1));
        return Some(tg(cx, f, true));
    }
    let my_id = room.players[me].id;
    if st.holder == my_id {
        if BOT_FLAGS.bankline {
            if let Some(sp) = bank_step(cx, me, pos, &mates, &enemies, goal) {
                cov(1);
                return Some(tg(cx, sp, false));
            }
        }
        let g = goal_target(room, team, pos);
        cov(2);
        return Some(tg(cx, g, false));
    }
    let holder = if st.holder != 0 { room.pidx(st.holder) } else { None };
    if let Some(h) = holder.filter(|&h| room.players[h].body.is_some() && room.players[h].alive) {
        let hp = egg_pos(cx, h, 0.3);
        if room.players[h].team != team {
            let posted = if BOT_FLAGS.bankline { posted_receiver(cx, team, &mates, goal, roles) } else { None };
            if posted == Some(me) {
                cov(3);
                let s = bank_spot(cx, me);
                return Some(tg(cx, s, true));
            }
            if BOT_FLAGS.eggform {
                let ms: Vec<usize> = match posted {
                    Some(pp) => mates.iter().copied().filter(|&p| p != pp).collect(),
                    None => mates.clone(),
                };
                if let Some(f) = egg_form(cx, me, h, hp, &ms, &enemies, home) {
                    cov(4);
                    return Some(f);
                }
            }
            if role == Role::Defense && hypot(hp.0 - home.0, hp.1 - home.1) > 12.0 && mates.len() > 1 {
                let f = floor_near(m, (home.0 + (hp.0 - home.0) * 0.35, home.1 + (hp.1 - home.1) * 0.35));
                cov(5);
                return Some(tg(cx, f, true));
            }
            cov(6);
            return Some(tg(cx, hp, false));
        }
        if role == Role::Defense {
            let mut near: Option<usize> = None;
            let mut nd = f64::INFINITY;
            for &e in &enemies {
                let a = egg_pos(cx, e, 0.0);
                let b = egg_pos(cx, e, 0.0);
                let d = hypot(a.0 - hp.0, b.1 - hp.1);
                if d < nd {
                    nd = d;
                    near = Some(e);
                }
            }
            if let (Some(n), true) = (near, nd < 8.0) {
                let ep = egg_pos(cx, n, 0.2);
                cov(7);
                return Some(tg(cx, ((ep.0 * 2.0 + hp.0) / 3.0, (ep.1 * 2.0 + hp.1) / 3.0), false));
            }
        }
        if BOT_FLAGS.eggbank {
            let rc = bank_receiver(cx, h, &mates, goal, roles);
            if rc == Some(me) {
                if BOT_FLAGS.bankline {
                    if let Some(sp) = bank_line_spot(cx, h, me) {
                        let slow = hypot(sp.0 - pos.0, sp.1 - pos.1) < 1.2;
                        cov(8);
                        return Some(tg(cx, sp, slow));
                    }
                }
                let s = bank_spot(cx, me);
                cov(9);
                return Some(tg(cx, s, true));
            }
        }
        cov(10);
        let (gx, gy) = (goal.0 - hp.0, goal.1 - hp.1);
        let g0 = hypot(gx, gy);
        let gl = if g0 == 0.0 || g0.is_nan() { 1.0 } else { g0 };
        let mut others: Vec<usize> = mates.iter().copied().filter(|&p| p != h).collect();
        others.sort_by_key(|&p| id_of(room, p));
        let slot = others.iter().position(|&p| p == me).map_or(-1i64, |i| i as i64);
        let side = if slot % 2 != 0 { 1.0 } else { -1.0 };
        let ahead = jsnum::min(6.0, gl);
        let wide = 3.0 + 2.0 * (slot as f64 / 2.0).floor();
        let f = floor_near(m, (hp.0 + (gx / gl) * ahead + (-gy / gl) * side * wide, hp.1 + (gy / gl) * ahead + (gx / gl) * side * wide));
        return Some(tg(cx, f, true));
    }
    // loose: our two closest go for it, the rest cover
    let loose = (st.x + st.vx * 0.35, st.y + st.vy * 0.35);
    let egg2 = floor_near(m, loose);
    let mut order: Vec<(usize, f64)> = Vec::with_capacity(mates.len());
    for &p in &mates {
        let q = egg_pos(cx, p, 0.0);
        order.push((p, hypot(q.0 - egg2.0, q.1 - egg2.1)));
    }
    // (a comparator of differences, V8's stable sort: the same order as a stable sort by the distance)
    order.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
    let rank = order.iter().position(|e| e.0 == me).map_or(-1i64, |i| i as i64);
    let our_throw = st.thrower != 0 && room.player(st.thrower).is_some_and(|p| p.team == team) && room.tick - st.thrown_at < INTERCEPT_TICKS;
    if rank == 0 || (rank == 1 && !our_throw) || order.len() <= 2 {
        cov(11);
        return Some(tg(cx, egg2, false));
    }
    if BOT_FLAGS.bankline && posted_receiver(cx, team, &mates, goal, roles) == Some(me) {
        let s = bank_spot(cx, me);
        cov(12);
        return Some(tg(cx, s, true));
    }
    if role == Role::Defense {
        let f = floor_near(m, (home.0 + (egg2.0 - home.0) * 0.3, home.1 + (egg2.1 - home.1) * 0.3));
        cov(13);
        return Some(tg(cx, f, true));
    }
    let f = floor_near(m, ((egg2.0 + goal.0) / 2.0, egg2.1 + if rank % 2 != 0 { 4.0 } else { -4.0 }));
    cov(14);
    Some(tg(cx, f, true))
}

/// eggBot.ts offLine: how far p is from the segment a..a+u*len, and how far along it
fn off_line(a: Pt, u: Pt, len: f64, p: Pt) -> (f64, f64) {
    let t = jsnum::max(0.0, jsnum::min(len, (p.0 - a.0) * u.0 + (p.1 - a.1) * u.1));
    (hypot(a.0 + u.0 * t - p.0, a.1 + u.1 * t - p.1), t)
}

struct Way {
    d: Pt,
    off: f64,
    time: f64,
}
/// eggBot.ts bankPass0 (Expert, Elite with eggbank): a bank shot off one wall to a teammate in our end zone
fn bank_pass(cx: &mut Ctx, me: usize, mates: &[usize], enemies: &[usize]) -> Option<Pt> {
    let room = cx.room;
    let m = &room.map;
    let team = room.players[me].team;
    let zs = zones(m, goal_zone_team(m, team));
    let in_zone = |p: Pt| zs.iter().any(|&f| p.0.floor() == m.features[f].x as f64 && p.1.floor() == m.features[f].y as f64);
    let mut targets = vec![];
    for &t in mates {
        let q = egg_pos(cx, t, 0.0);
        if in_zone(q) {
            targets.push(t);
        }
    }
    if targets.is_empty() {
        return None;
    }
    let b0 = room.players[me].body.as_ref().unwrap();
    let from = (b0.x, b0.y);
    let mv = place_vel(cx, me);
    let lane_gap = PHYS.ball_radius + catch_dist() + 0.3;
    let window = BANK_TICKS / TICK_RATE - 0.15;
    let close = catch_dist() * if BOT_FLAGS.bankline { 0.85 } else { 0.7 };
    let mut try_way = |cx: &mut Ctx, a: f64, t: usize| -> Option<Way> {
        let d = (cos(a), sin(a));
        let (sx, sy) = egg_throw_start(cx, from, d);
        let hit = wall_ray(cx, sx, sy, d, 16.0)?;
        let dn = d.0 * hit.2 + d.1 * hit.3;
        if dn > -0.3 {
            return None;
        }
        let back = egg_radius() / -dn;
        let b = (hit.0 - d.0 * back, hit.1 - d.1 * back);
        let d1 = hypot(b.0 - sx, b.1 - sy);
        let t1 = fly_time(throw_speed(), d1);
        if !(t1 < 1.6) {
            return None;
        }
        let v1 = throw_speed() - egg_damping() * d1;
        if v1 * -dn < 2.0 {
            return None;
        }
        let (ox, oy) = (d.0 - (1.0 + EGG_RESTITUTION) * dn * hit.2, d.1 - (1.0 + EGG_RESTITUTION) * dn * hit.3);
        let os = hypot(ox, oy);
        let u = (ox / os, oy / os);
        let tp = egg_pos(cx, t, if BOT_FLAGS.bankline { jsnum::min(0.8, t1 + 0.2) } else { jsnum::min(0.4, t1) });
        let near = off_line(b, u, 20.0, tp);
        if near.1 < 0.4 {
            return None;
        }
        let t2 = fly_time(v1 * os, near.1);
        if !(t1 + t2 < window) {
            return None;
        }
        if wall_ray(cx, b.0, b.1, u, near.1).is_some() {
            return None;
        }
        let start = (sx, sy);
        for &o in mates {
            let q = egg_pos(cx, o, 0.2);
            if off_line(start, d, d1, q).0 < catch_dist() + 0.25 {
                return None;
            }
        }
        for &e in enemies {
            let q = egg_pos(cx, e, 0.25);
            if off_line(start, d, d1, q).0 < lane_gap {
                return None;
            }
            let q = egg_pos(cx, e, t1);
            if off_line(b, u, near.1, q).0 < lane_gap {
                return None;
            }
        }
        let me_later = (from.0 + mv.0 * THROWER_SPEED * (t1 + t2 / 2.0), from.1 + mv.1 * THROWER_SPEED * (t1 + t2 / 2.0));
        let mine = off_line(b, u, near.1, me_later);
        if mine.0 < catch_dist() + PHYS.ball_radius && mine.1 < near.1 - 0.5 {
            return None;
        }
        Some(Way { d, off: near.0, time: t1 + t2 })
    };
    let mut best: Option<(Way, f64, usize)> = None;
    let consider = |cx: &mut Ctx, a: f64, t: usize, best: &mut Option<(Way, f64, usize)>, tw: &mut dyn FnMut(&mut Ctx, f64, usize) -> Option<Way>| {
        if let Some(r) = tw(cx, a, t) {
            let take = match best {
                None => true,
                Some((b, _, _)) => r.off < b.off - 0.05 || ((r.off - b.off).abs() <= 0.05 && r.time < b.time),
            };
            if take {
                *best = Some((r, a, t));
            }
        }
    };
    let coarse = 72;
    for i in 0..coarse {
        for &t in &targets {
            consider(cx, (i as f64 / coarse as f64) * std::f64::consts::PI * 2.0, t, &mut best, &mut try_way);
        }
    }
    let (a0, t0) = match &best {
        None => return None,
        Some((_, a, t)) => (*a, *t),
    };
    let step = (std::f64::consts::PI * 2.0) / coarse as f64;
    for j in -10..=10 {
        consider(cx, a0 + (j as f64 / 10.0) * step, t0, &mut best, &mut try_way);
    }
    best.and_then(|(w, _, _)| (w.off < close).then_some(w.d))
}

/// eggBot.ts eggBotThrow: the holder passes (a way to throw) or keeps running (None). `tactics`: the holder's skill
pub fn egg_bot_throw(cx: &mut Ctx, me: usize, tactics: i32, roles: &dyn Fn(u8) -> Option<Role>) -> Option<Pt> {
    let room = cx.room;
    room.players[me].body.as_ref()?;
    let m = &room.map;
    let pos = egg_pos(cx, me, 0.0);
    let team = room.players[me].team;
    let everyone = live(room);
    let enemies: Vec<usize> = everyone.iter().copied().filter(|&p| room.players[p].team != team).collect();
    let mates: Vec<usize> = everyone.iter().copied().filter(|&p| room.players[p].team == team && p != me).collect();
    if mates.is_empty() {
        return None;
    }
    let goal = goal_of(room, team);
    let rcv = if BOT_FLAGS.eggbank {
        let mut all = vec![me];
        all.extend_from_slice(&mates);
        bank_receiver(cx, me, &all, goal, roles)
    } else {
        None
    };
    let every = if tactics == 1 {
        BANK2_REGULAR_EVERY
    } else if rcv.is_some() {
        BANK_EVERY_SET
    } else {
        BANK_EVERY
    };
    let id = room.players[me].id;
    let looked = get(&cx.books.egg.looked, id).map_or(-1e9, |t| t as f64);
    if (tactics == 3 || (BOT_FLAGS.eggbank && tactics == 2) || (BOT_FLAGS.bankline && tactics == 1 && rcv.is_some())) && hypot(goal.0 - pos.0, goal.1 - pos.1) > 3.0 && room.tick as f64 - looked >= every as f64 {
        put(&mut cx.books.egg.looked, id, room.tick);
        if let Some(d) = bank_pass(cx, me, &mates, &enemies) {
            cov(15);
            return Some(d);
        }
    }
    let mut threat = f64::INFINITY;
    for &e in &enemies {
        let ep = egg_pos(cx, e, 0.0);
        let ev = place_vel(cx, e);
        let (dx, dy) = (pos.0 - ep.0, pos.1 - ep.1);
        let d = hypot(dx, dy);
        let closing = if d > 0.01 { (ev.0 * dx + ev.1 * dy) / d } else { 0.0 };
        threat = jsnum::min(threat, d - jsnum::max(0.0, closing) * 0.35);
    }
    let my_goal_dist = hypot(goal.0 - pos.0, goal.1 - pos.1);
    let zs = zones(m, goal_zone_team(m, team));
    let mut best: Option<(Pt, f64)> = None;
    for &t in &mates {
        let tp = egg_pos(cx, t, 0.0);
        let dist = hypot(tp.0 - pos.0, tp.1 - pos.1);
        if dist < 2.2 || dist > 16.0 {
            continue;
        }
        let aim = egg_pos(cx, t, jsnum::min(1.2, dist / throw_speed()));
        if !clear_line(m, pos, aim) {
            continue;
        }
        let (ax, ay) = (aim.0 - pos.0, aim.1 - pos.1);
        let a0 = hypot(ax, ay);
        let al = if a0 == 0.0 || a0.is_nan() { 1.0 } else { a0 };
        let (mut lane, mut mark) = (f64::INFINITY, f64::INFINITY);
        for &e in &enemies {
            let ep = egg_pos(cx, e, 0.2);
            let u = jsnum::max(0.0, jsnum::min(1.0, ((ep.0 - pos.0) * ax + (ep.1 - pos.1) * ay) / (al * al)));
            lane = jsnum::min(lane, hypot(pos.0 + ax * u - ep.0, pos.1 + ay * u - ep.1));
            mark = jsnum::min(mark, hypot(ep.0 - aim.0, ep.1 - aim.1));
        }
        if lane < PHYS.ball_radius + catch_dist() + 0.3 || mark < 2.0 {
            continue;
        }
        let gain = my_goal_dist - hypot(goal.0 - aim.0, goal.1 - aim.1);
        let in_zone = zs.iter().any(|&f| aim.0.floor() == m.features[f].x as f64 && aim.1.floor() == m.features[f].y as f64);
        let score = gain + jsnum::min(mark, 8.0) * 0.6 + if in_zone { 20.0 } else { 0.0 };
        if best.map_or(true, |b| score > b.1) {
            best = Some(((ax / al, ay / al), score));
        }
    }
    let Some((bd, bs)) = best else {
        cov(19);
        return None;
    };
    if bs >= 20.0 {
        if BOT_FLAGS.bankline && rcv.is_some() && threat > BANK2_SAFE && my_goal_dist > 6.0 {
            let t = room.tick;
            let h = get(&cx.books.egg.hold, id);
            let at = match h {
                Some((at, last)) if t - last <= 12 => at,
                _ => t,
            };
            put(&mut cx.books.egg.hold, id, (at, t));
            if t - at < BANK2_HOLD {
                cov(16);
                return None;
            }
        }
        cov(17);
        return Some(bd);
    }
    cx.books.egg.hold.retain(|e| e.0 != id);
    if (threat < 2.6 && bs > -3.0) || (threat < 4.5 && bs > 6.0) {
        cov(18);
        return Some(bd);
    }
    cov(19);
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    /// an arena with a ceiling: the egg's ray from the middle up past the top wall meets nothing
    /// (physics.ts createWorld leaves the tile walls touching nothing, and the cast skips them), as the room's world of
    /// the layered path (shell.rs walls_off); the same map without its shell meets the wall
    #[test]
    fn shell_walls_off_for_the_ray() {
        let def: serde_json::Value = serde_json::from_str(include_str!("../../maps/gap9-shell-egg.json")).unwrap();
        let mut plain = def.clone();
        plain.as_object_mut().unwrap().remove("shell");
        let balls = serde_json::json!([{ "id": 1, "team": 1, "name": "a", "bot": "elite" }, { "id": 2, "team": 2, "name": "b", "bot": "elite" }]);
        for (d, walls) in [(&def, 0), (&plain, 1)] {
            let mut world = super::super::world::World::new(1);
            world.on_message(true, serde_json::json!({ "t": "roster", "map": d, "settings": {}, "balls": balls }).to_string().as_bytes());
            let w = EggWalls::new(world.room.as_ref().expect("a room"));
            let hits = w.ray((22.5, 10.5), (22.5, -2.0), CAT_WALL | CAT_EGG_POST);
            assert_eq!(hits.len().min(1), walls, "{:?}", hits);
        }
    }
}
