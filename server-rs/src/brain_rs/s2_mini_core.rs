//! The core mini-games in the Rust brain (minis/core.ts statement for statement): Keep-away and King of the hill, as the
//! brain's copy of the room plays them (setup, begin, fromData, botTarget), and Spleef (its floor is the map's crumbling
//! tiles, the hazards pack's: hazards.rs; its bots' look ahead, spleefKeys, and the hop between plans, mustHop; the
//! block's grace and each ball's hop, extraIn). The shared Mini parts are s2_mini.rs's.
use serde_json::Value;

use super::bot::{Bot, Ctx, Target};
use super::consts::{KEY_DOWN, KEY_JUMP, KEY_LEFT, KEY_RIGHT, KEY_UP, PHYS, TICK_RATE};
use super::jsnum::hypot;
use super::rng::Rng;
use super::s2_mini::{pt, tgt, Core, Game, Pt};
use super::world::{Phase, Room};

/// the ids proven end to end against the TypeScript twin (s2_mini.rs plays)
pub const PROVEN: &[&str] = &["keepaway", "koth", "spleef"];

/// whether the Rust brain plays this Spleef map (s2.rs plays2; s2_mini.rs plays refuses its crumbling floor): the map as
/// scope 1's map code takes it with its crumbling tiles read as floor and their settings aside (the floor is the hazards
/// pack's, hazards.rs, of kinds it ports), no host rules but those the copy needs nothing for, bots of the levels decide has
pub fn spleef_plays(def: &Value, settings: &Value, levels: &[&str]) -> bool {
    if super::s2_mini::mini_id(def) != Some("spleef") {
        return false;
    }
    let mut d2 = def.clone();
    d2["mode"] = Value::from("ctf");
    d2["mini"] = Value::Null;
    d2["goal"] = Value::Null;
    d2["jump"] = Value::Null;
    d2["traps"] = Value::Null;
    let floor = |rows: &mut Value| {
        for r in rows.as_array_mut().into_iter().flatten() {
            if let Some(t) = r.as_str() {
                *r = Value::from(t.replace(super::view::CRUMBLE_CHAR, "."));
            }
        }
    };
    floor(&mut d2["tiles"]);
    for l in d2["layers"].as_array_mut().into_iter().flatten() {
        if let Some(o) = l.as_object_mut() {
            o.remove("traps");
        }
        floor(&mut l["tiles"]);
    }
    haz_aside(&mut d2);
    let d3 = d2.clone();
    // (abilities and item pads: s2b.rs plays them, s2_abil.rs MODE_ABIL)
    (super::s2_abil::mode_gate(def, &mut d2, settings, levels) && levels.iter().all(|l| super::world::level_ok(l))) || flag_read(def, d3, settings, levels)
}

/// the rest of what a flag game of its own takes on its map (world.rs plays_flag on the map read as a
/// flag map, its abilities and one floor's item pads set aside as mode_gate does): item pads on a map of layers, the map's
/// own Boost, rotating orbs and game, free objects past a mode's old list, wall pieces, map balls, contraptions and props,
/// egg spots and Rally ball tiles, the host's Jump, Jump height or Boost beside item pads. Spleef's bots read none of it
/// (spleefKeys and mustHop read the crumbling floor, the room's hopOn its Jump); a ball out of the round runs the flag
/// decide on the copy's map, as a flag game's bots do; the copy's props stay where the map starts them (a mini-game's room
/// sends no props block) and its spares are the room's (live() skips them). spm-lpads, spm-own, spm-objs,
/// spm-shapes, spm-balls, spm-props, spm-eq, every level and rule group. Not a script or drawn walls: the site's gate sends
/// neither to a Rust room ("map features"), so no recording has them; nor smooth terrain, cannon or pit tiles, or a
/// gravity map (no recording)
fn flag_read(def: &Value, mut d: Value, settings: &Value, levels: &[&str]) -> bool {
    let t = super::w3shared::truthy;
    let grav = def["gravity"].as_f64().unwrap_or(0.0) != 0.0;
    if grav || t(&def["script"]) || t(&def["drawn"]) {
        return false;
    }
    let s = super::s2_abil::strip_b2(def, &mut d, settings);
    super::world::plays_flag(&d, &s, levels)
}

/// the Spleef map the gates judge (`d`, read as a flag map, its crumbling floor already floor and its
/// traps settings gone) without the hazards pack's other kinds: their tiles read as floor on every floor, their free
/// objects gone
fn haz_aside(d: &mut Value) {
    let floor = |rows: &mut Value| {
        for r in rows.as_array_mut().into_iter().flatten() {
            if let Some(t) = r.as_str() {
                *r = Value::from(t.replace(['¦', '¨', '¤', '¬', '£', '¢', '¥', '¡', '¿', '©'], "."));
            }
        }
    };
    floor(&mut d["tiles"]);
    for l in d["layers"].as_array_mut().into_iter().flatten() {
        floor(&mut l["tiles"]);
    }
    if let Some(o) = d["objects"].as_array_mut() {
        o.retain(|o| !o["kind"].as_str().is_some_and(|k| super::map::HAZ_KINDS.contains(&k)));
    }
}

/// RCrumble.l != 0 for each crumbling patch of the index: on a layer (its zone's floor, hazards.rs BotHaz::of)
fn crumbles_on_layers(hz: &super::hazards::BotHaz, n: usize) -> Vec<bool> {
    let mut on = vec![false; n];
    for z in hz.zones.iter().filter(|z| z.kind == super::hazards::ZK::Crumble && z.l != 0) {
        if let Some(e) = on.get_mut(z.n) {
            *e = true;
        }
    }
    on
}

pub fn make(id: &str) -> Option<Box<dyn Game>> {
    Some(match id {
        "keepaway" => Box::new(KeepAway::default()),
        "koth" => Box::new(Koth::default()),
        "spleef" => Box::new(Spleef::default()),
        _ => return None,
    })
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}
fn pos(room: &Room, i: usize) -> (f64, f64) {
    let b = room.players[i].body.as_ref().unwrap();
    (b.x, b.y)
}
/// marksOf(def, k): (x, y) of each mark of that kind, in order
fn marks(def: &Value, k: &str) -> Vec<Pt> {
    def["marks"].as_array().into_iter().flatten().filter(|m| m["k"].as_str() == Some(k)).map(|m| pt(num(&m["x"]), num(&m["y"]))).collect()
}

// ---------------------------------------------------------------- Keep-away

#[derive(Default)]
struct KeepAway {
    /// d: holder (0 loose), x, y
    h: f64,
    x: f64,
    y: f64,
}
impl Game for KeepAway {
    fn setup(&mut self, _c: &mut Core, room: &Room, _rng: &mut Rng) {
        let s = marks(&room.map.def, "ball").first().copied().unwrap_or(pt(room.map.w as f64 / 2.0, room.map.h as f64 / 2.0));
        self.h = 0.0;
        self.x = s.x;
        self.y = s.y;
    }
    fn from_data(&mut self, _c: &mut Core, _room: &Room, d: &Value) {
        if d.is_object() {
            self.h = num(&d["h"]);
            self.x = num(&d["x"]);
            self.y = num(&d["y"]);
        }
    }
    fn bot_target(&mut self, c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        room.players[me].body.as_ref()?;
        if room.phase == Phase::Countdown {
            super::s2_mini::cov("KeepAway.bot_target.1");
            return Some(None);
        }
        let h = if self.h != 0.0 && !self.h.is_nan() { room.players.iter().position(|p| p.id as f64 == self.h) } else { None };
        let Some(h) = h.filter(|&h| room.players[h].body.is_some()) else { return Some(Some(tgt(cx, self.x, self.y, false, true))) };
        if h == me {
            let mut ch: Vec<Pt> = vec![];
            for p in c.live(room) {
                if p != me {
                    ch.push(Core::ahead(cx, p, 0.4));
                }
            }
            let spots = c.open_tiles(&cx.room.map, None);
            super::s2_mini::cov("KeepAway.bot_target.2");
            return Some(c.flee_from(cx, me, &ch, &spots));
        }
        let q = Core::ahead(cx, h, 0.35);
        super::s2_mini::cov("KeepAway.bot_target.3");
        Some(Some(tgt(cx, q.x, q.y, false, true)))
    }
}

// ---------------------------------------------------------------- King of the hill

#[derive(Default)]
struct Koth {
    /// d: the ring's middle and size
    x: f64,
    y: f64,
    r: f64,
}
impl Koth {
    /// spots()[0]: the first hill mark, else the open tile nearest the middle
    fn first_spot(c: &mut Core, room: &Room) -> Pt {
        let hills = marks(&room.map.def, "hill");
        if let Some(h) = hills.first() {
            return *h;
        }
        let m = &room.map;
        let open = c.open_tiles(m, None);
        let t = pt(m.w as f64 * 0.5, m.h as f64 * 0.5);
        let mut best = open.first().copied().unwrap_or(t);
        let mut bd = f64::INFINITY;
        for o in &open {
            let d = hypot(o.x - t.x, o.y - t.y);
            if d < bd {
                bd = d;
                best = *o;
            }
        }
        best
    }
    fn inside(&self, c: &Core, room: &Room) -> Vec<usize> {
        c.live(room)
            .into_iter()
            .filter(|&p| {
                let q = pos(room, p);
                hypot(q.0 - self.x, q.1 - self.y) < self.r
            })
            .collect()
    }
}
impl Game for Koth {
    fn setup(&mut self, c: &mut Core, room: &Room, _rng: &mut Rng) {
        let s = Koth::first_spot(c, room);
        self.x = s.x;
        self.y = s.y;
        self.r = 2.6;
    }
    fn from_data(&mut self, _c: &mut Core, _room: &Room, d: &Value) {
        if d.is_object() {
            self.x = num(&d["x"]);
            self.y = num(&d["y"]);
            self.r = num(&d["r"]);
        }
    }
    fn bot_target(&mut self, c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        room.players[me].body.as_ref()?;
        if room.phase == Phase::Countdown {
            super::s2_mini::cov("Koth.bot_target.1");
            return Some(None);
        }
        let q = pos(room, me);
        let in_ring = hypot(q.0 - self.x, q.1 - self.y) < self.r - 0.4;
        if in_ring {
            let mut foes: Vec<usize> = self.inside(c, room).into_iter().filter(|&p| p != me).collect();
            if !foes.is_empty() {
                super::team::js_sort(&mut foes, |a, b| pos(room, a).0 - pos(room, b).0);
                let fq = pos(room, foes[0]);
                let (ox, oy) = (fq.0 - self.x, fq.1 - self.y);
                let ol0 = hypot(ox, oy);
                let ol = if ol0 == 0.0 || ol0.is_nan() { 1.0 } else { ol0 };
                super::s2_mini::cov("Koth.bot_target.2");
                return Some(Some(tgt(cx, fq.0 + (ox / ol) * 1.2, fq.1 + (oy / ol) * 1.2, false, true)));
            }
        }
        super::s2_mini::cov("Koth.bot_target.3");
        Some(Some(tgt(cx, self.x, self.y, false, in_ring)))
    }
}

// ---------------------------------------------------------------- Spleef

/// SPLEEF_GRACE: the floor holds through the countdown and the first moments of play
const SPLEEF_GRACE: f64 = 90.0;
/// SPLEEF_BOT (by level 0 Rookie and below, 1 Regular, 2 Elite and Expert)
mod sb {
    pub const EVERY: [f64; 3] = [8.0, 5.0, 4.0];
    pub const H1: [i64; 3] = [30, 8, 12];
    pub const H2: [i64; 3] = [0, 22, 40];
    pub const EXT: [i64; 3] = [0, 20, 30];
    pub const LOOK: f64 = 3.0;
    pub const SPACE: f64 = 2.2;
    pub const CROWD: f64 = 6.0;
    pub const KILL: f64 = 30.0;
    pub const SLIDE: f64 = 0.75;
    pub const CRUISE: f64 = 3.0;
    pub const SPEED: f64 = 2.0;
    pub const OPEN: [f64; 3] = [10.0, 10.0, 6.0];
    pub const HUNT: f64 = 8.0;
    pub const HUNT_LEFT: usize = 1;
    pub const HUNT_AFTER: f64 = 25.0;
    pub const HUNT_RAMP: f64 = 5.0;
    pub const BUMP_MARGIN: f64 = 12.0;
    pub const USE: f64 = 1.0;
    pub const REFLEX: i64 = 6;
}
const DT: f64 = 1.0 / TICK_RATE as f64;
/// air.ts HOP
const HOP_LIFT: f64 = 6.0;
const HOP_REST: f64 = 0.0;
/// airLeft: how many more ticks a hop keeps a ball up (air.ts stepAir's sums from its height and climb)
fn air_left(z: f64, vz: f64) -> f64 {
    if !(z > 0.0) {
        return 0.0;
    }
    let (mut z, mut vz, mut n) = (z, vz, 0.0);
    while z > 0.0 && n < 600.0 {
        vz -= PHYS.air_gravity * DT;
        z += vz * DT;
        n += 1.0;
    }
    n
}
/// HOP_AIR: a hop's ticks off the floor's rules; HOP_FLY: how far a hop carries, in seconds of the speed at the press
fn hop_air() -> f64 {
    air_left(HOP_LIFT * DT, HOP_LIFT)
}
fn hop_fly() -> f64 {
    hop_air() * DT
}
const KEYS: [i64; 9] = [0, KEY_UP, KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP | KEY_LEFT, KEY_UP | KEY_RIGHT, KEY_DOWN | KEY_LEFT, KEY_DOWN | KEY_RIGHT];
const RING: [i64; 8] = [KEY_UP, KEY_UP | KEY_RIGHT, KEY_RIGHT, KEY_DOWN | KEY_RIGHT, KEY_DOWN, KEY_DOWN | KEY_LEFT, KEY_LEFT, KEY_UP | KEY_LEFT];
/// NEAR: for a first press the second presses worth trying
fn near_keys(k: i64) -> Vec<i64> {
    if k == 0 {
        let mut v = vec![0];
        v.extend_from_slice(&RING);
        return v;
    }
    let i = RING.iter().position(|&r| r == k).expect("a ring key");
    vec![0, k, RING[(i + 1) % 8], RING[(i + 7) % 8], RING[(i + 2) % 8], RING[(i + 6) % 8]]
}
/// ringOf: the RING index nearest a way of going (up is -y)
fn ring_of(vx: f64, vy: f64) -> usize {
    let r = super::jsnum::round(crate::jsmath::atan2(vx, -vy) / (std::f64::consts::PI / 4.0));
    let a = super::jsnum::rem(r, 8.0);
    super::jsnum::rem(a + 8.0, 8.0) as usize
}

/// a look ahead's ball (Sim)
#[derive(Clone, Copy, Debug)]
struct Sim {
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
    air: f64,
    rest: f64,
}
/// one run of the look ahead
#[derive(Clone, Copy, Debug)]
struct Run {
    s: Sim,
    n: usize,
    dead: i64,
    crowd: f64,
    kill: f64,
    hit: i64,
    hx: f64,
    hy: f64,
    hvx: f64,
    hvy: f64,
}

#[derive(Default)]
struct Spleef {
    grace: f64,
    /// each live ball's speed and hop as the block left them (seeVel: by id, insertion order)
    vel: Vec<(u8, [f64; 4])>,
    /// each ball's hop height and climb, dash rest and hop key (extraIn: p.air, powerOf(body).dashCd, jumpKey), by id
    air: Vec<(u8, f64, f64, f64, bool)>,
    /// the bots' plans: keys and until, by id
    plans: Vec<(u8, i64, f64)>,
    /// per map: 1 crumbling floor, 2 wall
    mask: Option<Vec<u8>>,
}

impl Spleef {
    fn air_of(&self, id: u8) -> (f64, f64, f64, bool) {
        self.air.iter().find(|a| a.0 == id).map_or((0.0, 0.0, 0.0, false), |a| (a.1, a.2, a.3, a.4))
    }
    fn vel_of(&self, id: u8) -> [f64; 4] {
        self.vel.iter().find(|v| v.0 == id).map_or([0.0; 4], |v| v.1)
    }
    fn see_vel(&mut self, room: &Room) {
        self.vel.clear();
        for p in &room.players {
            if !p.alive {
                continue;
            }
            let Some(b) = p.body.as_ref() else { continue };
            let a = self.air_of(p.id);
            self.vel.push((p.id, [b.vx, b.vy, a.0, a.1]));
        }
    }

    /// mustHop: on the floor, rested, the key up, and where we'll be SPLEEF_BOT.reflex ticks on is a hole by then
    fn must_hop(&self, room: &Room, me: usize) -> bool {
        let p = &room.players[me];
        let b = p.body.as_ref().unwrap();
        let (z, _, dash, jk) = self.air_of(p.id);
        let tick = room.tick as f64;
        if z > 0.0 || dash > 0.0 || jk || tick < self.grace {
            return false;
        }
        let Some(hz) = super::hazards::bot_haz_for(&room.map.def) else { return false };
        let ix = hz.tr();
        let l = sb::REFLEX as f64;
        let w = room.map.w as i64;
        let x = (b.x + b.vx * l * DT).floor() as i64;
        let y = (b.y + b.vy * l * DT).floor() as i64;
        let Some(&n) = ix.at.get(&(y * w + x)) else { return false };
        let c = &ix.crumbles[n];
        let s = room.feat.get(c.feat);
        let u = match s {
            Some(s) if s.s != 0 => s.u as f64,
            _ => {
                if x == b.x.floor() as i64 && y == b.y.floor() as i64 {
                    tick
                } else {
                    tick + l
                }
            }
        };
        let t = tick + l;
        let broken = |c: &crate::room::traps::Crumble, u: f64, t: f64| t >= u + c.warn as f64 && (c.off < 0 || t < u + c.warn as f64 + c.off as f64 + c.regrow as f64);
        if !broken(c, u, t) {
            return false;
        }
        let fly = hop_fly();
        let lx = (b.x + b.vx * fly).floor() as i64;
        let ly = (b.y + b.vy * fly).floor() as i64;
        let Some(&ln) = ix.at.get(&(ly * w + lx)) else { return false };
        let lc = &ix.crumbles[ln];
        let ls = room.feat.get(lc.feat);
        !(ls.is_some_and(|s| s.s != 0) && broken(lc, ls.unwrap().u as f64, tick + hop_air()))
    }

    #[allow(clippy::too_many_lines)]
    fn spleef_keys(&mut self, c: &Core, cx: &mut Ctx, me: usize, lv: usize, was: i64, noise: f64) -> i64 {
        let room = cx.room;
        let m = &room.map;
        let (w, h) = (m.w as i64, m.h as i64);
        let Some(hz) = super::hazards::bot_haz_for(&m.def) else { return 0 };
        let ix = hz.tr();
        if ix.crumbles.is_empty() {
            return 0;
        }
        let t0 = room.tick as f64;
        let p = &room.phys;
        let g0 = self.grace;
        let c0 = &ix.crumbles[0];
        let warn = c0.warn as f64;
        let gone = c0.warn as f64 + (if c0.off < 0 { 1e9 } else { c0.off as f64 }) + c0.regrow as f64;
        const R: f64 = 0.475;
        let wh = (w * h) as usize;
        let mut trig = vec![f64::INFINITY; wh];
        let on_layer = crumbles_on_layers(&hz, ix.crumbles.len());
        for (n, cr) in ix.crumbles.iter().enumerate() {
            if on_layer[n] {
                continue;
            }
            let Some(s) = room.feat.get(cr.feat) else { continue };
            if s.s != 0 && super::hazards::crumble_stage_of(&hz, n, t0, &room.feat) != 0 {
                for &k in hz.crumble_cells_of(n) {
                    trig[k as usize] = s.u as f64;
                }
            }
        }
        if self.mask.is_none() {
            let mut mk = vec![0u8; wh];
            for y in 0..h {
                for x in 0..w {
                    mk[(y * w + x) as usize] = if super::view::is_solid_char(m.grid[y as usize][x as usize]) {
                        2
                    } else if ix.at.contains_key(&(y * w + x)) {
                        1
                    } else {
                        0
                    };
                }
            }
            self.mask = Some(mk);
        }
        let mk = self.mask.as_ref().unwrap();
        let solid = |x: i64, y: i64| x < 0 || y < 0 || x >= w || y >= h || mk[(y * w + x) as usize] == 2;
        let has_floor = |k: i64| k >= 0 && (k as usize) < wh && mk[k as usize] == 1;
        let hzn = (sb::H1[lv] + sb::H2[lv]) as usize;
        let ext = sb::EXT[lv];
        let he = hzn + ext as usize;
        let damp = 1.0 / (1.0 + DT * p.damping);
        let air_damp = 1.0 / (1.0 + DT * PHYS.air_damping);
        let acc = p.accel * DT;
        let maxv = p.max_speed;
        let rest = p.wall_restitution;
        let e_ball = (1.0 + p.ball_restitution) / 2.0;
        let jump = super::w3shared::hop_on(room);
        let lead = if jump { sb::REFLEX as f64 } else { 0.0 };
        let (fly, hop_air_t) = (hop_fly(), hop_air());
        let step = |s: &mut Sim, keys: i64, hop: bool| -> bool {
            let read = hop || s.air <= 0.0;
            if hop {
                s.air = hop_air_t;
                s.rest = HOP_REST;
            }
            if read {
                let dx = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
                let dy = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
                if dx != 0.0 && s.vx * dx < maxv {
                    s.vx += dx * acc;
                }
                if dy != 0.0 && s.vy * dy < maxv {
                    s.vy += dy * acc;
                }
            }
            let up = s.air > 0.0;
            let dd = if up { air_damp } else { damp };
            s.vx *= dd;
            s.vy *= dd;
            s.x += s.vx * DT;
            s.y += s.vy * DT;
            let (cxx, cyy) = (s.x.floor() as i64, s.y.floor() as i64);
            if s.vx < 0.0 && solid((s.x - R).floor() as i64, cyy) {
                s.x = (s.x - R).floor() + 1.0 + R;
                s.vx = -s.vx * rest;
                s.vy *= sb::SLIDE;
            } else if s.vx > 0.0 && solid((s.x + R).floor() as i64, cyy) {
                s.x = (s.x + R).floor() - R;
                s.vx = -s.vx * rest;
                s.vy *= sb::SLIDE;
            }
            if s.vy < 0.0 && solid(cxx, (s.y - R).floor() as i64) {
                s.y = (s.y - R).floor() + 1.0 + R;
                s.vy = -s.vy * rest;
                s.vx *= sb::SLIDE;
            } else if s.vy > 0.0 && solid(cxx, (s.y + R).floor() as i64) {
                s.y = (s.y + R).floor() - R;
                s.vy = -s.vy * rest;
                s.vx *= sb::SLIDE;
            }
            if up {
                s.air -= 1.0;
            } else if s.rest > 0.0 {
                s.rest -= 1.0;
            }
            s.air > 0.0
        };
        // (the others, coasting, and the tiles they'll set off on the way)
        let others: Vec<usize> = c.live(room).into_iter().filter(|&o| o != me && c.in_round(room.players[o].id)).collect();
        let mut op: Vec<(Vec<f64>, Vec<f64>, Vec<bool>)> = vec![];
        for &o in &others {
            let ob = room.players[o].body.as_ref().unwrap();
            let v = self.vel_of(room.players[o].id);
            let mut os = Sim { x: ob.x, y: ob.y, vx: v[0], vy: v[1], air: air_left(v[2], v[3]), rest: 0.0 };
            let (mut xs, mut ys, mut ups) = (vec![0.0; he + 1], vec![0.0; he + 1], vec![false; he + 1]);
            for k in 0..=he {
                let up = if k > 0 { step(&mut os, 0, false) } else { os.air > 0.0 };
                xs[k] = os.x;
                ys[k] = os.y;
                ups[k] = up;
                if up || t0 + (k as f64) < g0 {
                    continue;
                }
                let cc = os.y.floor() as i64 * w + os.x.floor() as i64;
                if cc >= 0 && cc < w * h && !(trig[cc as usize] <= t0) {
                    trig[cc as usize] = super::jsnum::min(trig[cc as usize], t0 + k as f64);
                }
            }
            op.push((xs, ys, ups));
        }
        // (how open the floor is round each spot: a summed table)
        let sw = (w + 1) as usize;
        let mut sum = vec![0.0f64; sw * (h as usize + 1)];
        for y in 0..h as usize {
            let mut row = 0.0;
            for x in 0..w as usize {
                let cc = y * w as usize + x;
                row += if has_floor(cc as i64) && trig[cc] == f64::INFINITY { 1.0 } else { 0.0 };
                sum[(y + 1) * sw + x + 1] = sum[y * sw + x + 1] + row;
            }
        }
        let open_at = |fx: f64, fy: f64| -> f64 {
            let (x, y) = (fx.floor() as i64, fy.floor() as i64);
            let (x0, y0, x1, y1) = (0.max(x - 3), 0.max(y - 3), w.min(x + 4), h.min(y + 4));
            if x1 <= x0 || y1 <= y0 {
                return 0.0;
            }
            let at = |yy: i64, xx: i64| sum[yy as usize * sw + xx as usize];
            (at(y1, x1) - at(y0, x1) - at(y1, x0) + at(y0, x0)) / 49.0
        };
        // (ours: our own first visits on this run, tile and tick; a run's trail is the first r.n)
        let mut mine: Vec<(i64, f64)> = Vec::with_capacity(he + 2);
        let mine_at = |mine: &[(i64, f64)], cc: i64| -> f64 { mine.iter().rev().find(|e| e.0 == cc).map_or(f64::INFINITY, |e| e.1) };
        let trig_at = |trig: &[f64], cc: i64| -> Option<f64> { if cc >= 0 && (cc as usize) < trig.len() { Some(trig[cc as usize]) } else { None } };
        let broken_at = |trig: &[f64], mine: &[(i64, f64)], cc: i64, t: f64, ours: bool| -> bool {
            if !has_floor(cc) {
                return false;
            }
            let mut tr = trig[cc as usize];
            if ours {
                tr = super::jsnum::min(tr, mine_at(mine, cc));
            }
            t >= tr + warn && t < tr + gone
        };
        let me_p = &room.players[me];
        let mb = me_p.body.as_ref().unwrap();
        let (q, v) = ((mb.x, mb.y), (mb.vx, mb.vy));
        let (az, avz, dash, jk) = self.air_of(me_p.id);
        let air0 = air_left(az, avz);
        let rest0 = if air0 > 0.0 { HOP_REST } else { dash };
        if air0 <= 0.0 && t0 >= g0 {
            let cc = q.1.floor() as i64 * w + q.0.floor() as i64;
            if cc >= 0 && cc < w * h && has_floor(cc) {
                trig[cc as usize] = super::jsnum::min(trig[cc as usize], t0);
            }
        }
        // (late in a round, go after the nearest ball)
        let mut hunt: Option<(f64, f64, f64, f64, f64)> = None;
        if lv >= 2 && !others.is_empty() && (others.len() <= sb::HUNT_LEFT || t0 - self.grace > sb::HUNT_AFTER * TICK_RATE as f64) {
            let (mut tg, mut td) = (others[0], f64::INFINITY);
            for &o in &others {
                let ob = room.players[o].body.as_ref().unwrap();
                let d = hypot(ob.x - q.0, ob.y - q.1);
                if d < td {
                    td = d;
                    tg = o;
                }
            }
            let tb = room.players[tg].body.as_ref().unwrap();
            let pp = (tb.x, tb.y);
            let (mut hx, mut hy) = (0.0, 0.0);
            for yy in pp.1.floor() as i64 - 3..=pp.1.floor() as i64 + 3 {
                for xx in pp.0.floor() as i64 - 3..=pp.0.floor() as i64 + 3 {
                    if xx < 0 || yy < 0 || xx >= w || yy >= h {
                        continue;
                    }
                    let cc = yy * w + xx;
                    if !has_floor(cc) || trig[cc as usize] == f64::INFINITY || trig[cc as usize] > t0 + 20.0 {
                        continue;
                    }
                    let (dx, dy) = (xx as f64 + 0.5 - pp.0, yy as f64 + 0.5 - pp.1);
                    let d2 = dx * dx + dy * dy;
                    if d2 < 0.01 {
                        continue;
                    }
                    hx += dx / d2;
                    hy += dy / d2;
                }
            }
            let hl = hypot(hx, hy);
            if hl > 0.05 {
                hx /= hl;
                hy /= hl;
            } else {
                let tdd = if td == 0.0 || td.is_nan() { 1.0 } else { td };
                hx = (pp.0 - q.0) / tdd;
                hy = (pp.1 - q.1) / tdd;
            }
            let wt = sb::HUNT * (1.0 + super::jsnum::max(0.0, (t0 - self.grace) / TICK_RATE as f64 - sb::HUNT_AFTER) / sb::HUNT_RAMP);
            hunt = Some((pp.0 - hx * 1.2, pp.1 - hy * 1.2, hx, hy, wt));
        }
        let (h1, h2) = (sb::H1[lv], sb::H2[lv]);
        let attack = lv >= 2;
        let hzf = hzn as f64;
        // advance: one run on from tick k0 to k1 holding these keys (hop: a hop at k0, when it can)
        let advance = |trig: &[f64], mine: &mut Vec<(i64, f64)>, r: &mut Run, keys: i64, k0: i64, k1: i64, hop: bool| {
            mine.truncate(r.n);
            let mut k = k0;
            while k <= k1 {
                let kf = k as f64;
                let mut hh = hop && k == k0;
                if !hh && lead != 0.0 && k > 1 && r.s.air <= 0.0 && r.s.rest <= 0.0 {
                    let ac = (r.s.y + r.s.vy * lead * DT).floor() as i64 * w + (r.s.x + r.s.vx * lead * DT).floor() as i64;
                    if ac >= 0 && ac < w * h && broken_at(trig, mine, ac, t0 + kf + lead, true) {
                        let lc = (r.s.y + r.s.vy * fly).floor() as i64 * w + (r.s.x + r.s.vx * fly).floor() as i64;
                        hh = lc >= 0 && lc < w * h && has_floor(lc) && !broken_at(trig, mine, lc, t0 + kf + hop_air_t, true);
                    }
                }
                if step(&mut r.s, keys, hh) {
                    k += 1;
                    continue;
                }
                let t = t0 + kf;
                let cc = r.s.y.floor() as i64 * w + r.s.x.floor() as i64;
                if t >= g0 && !trig_at(trig, cc).is_some_and(|tr| tr <= t) && mine_at(mine, cc) == f64::INFINITY {
                    mine.push((cc, t));
                }
                if broken_at(trig, mine, cc, if r.hit >= 0 { t + sb::BUMP_MARGIN } else { t }, true) {
                    r.dead = k;
                    break;
                }
                for j in 0..op.len() {
                    let (ox, oy);
                    if j as i64 == r.hit {
                        r.hvx *= damp;
                        r.hvy *= damp;
                        r.hx += r.hvx * DT;
                        r.hy += r.hvy * DT;
                        ox = r.hx;
                        oy = r.hy;
                        let oc = oy.floor() as i64 * w + ox.floor() as i64;
                        if r.kill == 0.0 && broken_at(trig, mine, oc, t, false) {
                            r.kill = 1.0 - kf / (hzf * 2.0);
                        }
                    } else {
                        if op[j].2[k as usize] {
                            continue;
                        }
                        ox = op[j].0[k as usize];
                        oy = op[j].1[k as usize];
                    }
                    let (ddx, ddy) = (ox - r.s.x, oy - r.s.y);
                    let d = hypot(ddx, ddy);
                    if d < sb::SPACE && k as usize <= hzn {
                        r.crowd += (sb::SPACE - d) / hzf;
                    }
                    if r.hit < 0 && d < 2.0 * R && d > 1e-6 {
                        let (nx, ny) = (ddx / d, ddy / d);
                        let ovx = (op[j].0[k as usize] - op[j].0[k as usize - 1]) / DT;
                        let ovy = (op[j].1[k as usize] - op[j].1[k as usize - 1]) / DT;
                        let rel = (r.s.vx - ovx) * nx + (r.s.vy - ovy) * ny;
                        if rel > 0.0 {
                            let jj = e_ball * rel;
                            r.s.vx -= jj * nx;
                            r.s.vy -= jj * ny;
                            r.hit = j as i64;
                            r.hx = ox;
                            r.hy = oy;
                            r.hvx = ovx + jj * nx;
                            r.hvy = ovy + jj * ny;
                        }
                    }
                }
                k += 1;
            }
            r.n = mine.len();
        };
        // wayOn: after the look ahead, a way on for EXT ticks more; the tick the best of them falls (Infinity: one lives)
        let way_on = |trig: &[f64], mine: &mut Vec<(i64, f64)>, r: &Run, k2: i64| -> f64 {
            if ext <= 0 {
                return f64::INFINITY;
            }
            let s = r.s;
            let i = RING.iter().position(|&x| x == k2).unwrap_or_else(|| ring_of(s.vx, s.vy));
            let mut latest = -1.0f64;
            for a in 0..4 {
                let hop = a == 3;
                if hop && (!jump || s.rest > 0.0 || s.air > 0.0) {
                    break;
                }
                let mut rc = *r;
                let keys = if hop { RING[i] } else if a == 0 { k2 } else { RING[(i + if a == 1 { 2 } else { 6 }) % 8] };
                advance(trig, mine, &mut rc, keys, hzn as i64 + 1, he as i64, hop);
                if rc.dead < 0 {
                    return f64::INFINITY;
                }
                latest = super::jsnum::max(latest, rc.dead as f64);
            }
            latest
        };
        let score = |trig: &[f64], mine: &mut Vec<(i64, f64)>, r2: &Run, k2: i64| -> f64 {
            let s = r2.s;
            mine.truncate(r2.n);
            if r2.dead >= 0 {
                return -1000.0 + r2.dead as f64;
            }
            let sp = hypot(s.vx, s.vy);
            let (ux, uy) = if sp > 0.3 { (s.vx / sp, s.vy / sp) } else { (0.0, 0.0) };
            let tend = t0 + hzf;
            let (fx, fy) = (s.x + s.vx * 0.25, s.y + s.vy * 0.25);
            let mut room_sc = 0.0;
            let rr = sb::LOOK;
            for yy in (fy - rr).floor() as i64..=(fy + rr).floor() as i64 {
                for xx in (fx - rr).floor() as i64..=(fx + rr).floor() as i64 {
                    if xx < 0 || yy < 0 || xx >= w || yy >= h {
                        continue;
                    }
                    let cc = yy * w + xx;
                    if !has_floor(cc) {
                        continue;
                    }
                    let (ddx, ddy) = (xx as f64 + 0.5 - s.x, yy as f64 + 0.5 - s.y);
                    let d = hypot(ddx, ddy);
                    if d > rr + 0.5 {
                        continue;
                    }
                    let arrive = tend + super::jsnum::round((d / super::jsnum::max(2.0, sp)) * TICK_RATE as f64);
                    if broken_at(trig, mine, cc, arrive, true) || broken_at(trig, mine, cc, arrive + warn, true) {
                        continue;
                    }
                    let along = if d > 0.1 { (ddx * ux + ddy * uy) / d } else { 0.0 };
                    room_sc += (1.0 + 0.6 * along) / (1.0 + 0.35 * d);
                }
            }
            let o = sb::OPEN;
            let far = o[0] * open_at(s.x, s.y) + o[1] * open_at(s.x + ux * 2.5, s.y + uy * 2.5) + o[2] * open_at(s.x + ux * 5.0, s.y + uy * 5.0);
            let mut sc = room_sc + far - r2.crowd * sb::CROWD + (if attack { r2.kill * sb::KILL } else { 0.0 });
            if let Some((ax, ay, hx, hy, wt)) = hunt {
                sc += wt * (-hypot(s.x - ax, s.y - ay) / 4.0 + (0.5 * (s.vx * hx + s.vy * hy)) / p.max_speed);
            }
            sc += super::jsnum::min(sp, sb::CRUISE) * sb::SPEED;
            sc -= r2.n as f64 * sb::USE;
            let later = way_on(trig, mine, r2, k2);
            if later != f64::INFINITY {
                sc = -500.0 + later - hzf + sc * 0.01;
            }
            sc
        };
        let start = || Run { s: Sim { x: q.0, y: q.1, vx: v.0, vy: v.1, air: air0, rest: rest0 }, n: 0, dead: -1, crowd: 0.0, kill: 0.0, hit: -1, hx: 0.0, hy: 0.0, hvx: 0.0, hvy: 0.0 };
        let can_hop = jump && air0 <= 0.0 && rest0 <= 0.0 && !jk;
        let (mut best, mut bs, mut best_hop) = (was, f64::NEG_INFINITY, false);
        let mut hp: i64 = if can_hop { 1 } else { 0 };
        while hp >= 0 {
            let k1s: Vec<i64> = if hp == 1 { vec![was] } else { KEYS.to_vec() };
            for k1 in k1s {
                let mut b1 = f64::NEG_INFINITY;
                let mut r1 = start();
                advance(&trig, &mut mine, &mut r1, k1, 1, h1, hp == 1);
                let k2s: Vec<i64> = if r1.dead >= 0 || h2 <= 0 { vec![-1] } else if hp == 1 { KEYS.to_vec() } else { near_keys(k1) };
                for k2 in k2s {
                    let mut r2 = r1;
                    if r2.dead < 0 && h2 > 0 {
                        advance(&trig, &mut mine, &mut r2, if k2 < 0 { k1 } else { k2 }, h1 + 1, hzn as i64, false);
                    }
                    let sc = score(&trig, &mut mine, &r2, if k2 < 0 { k1 } else { k2 });
                    if sc > b1 {
                        b1 = sc;
                    }
                }
                let tot = b1 + (if k1 == was && hp == 0 { 0.3 } else { 0.0 }) + (if noise != 0.0 { (cx.rng.random() - 0.5) * noise * 20.0 } else { 0.0 });
                if tot > bs {
                    bs = tot;
                    best = k1;
                    best_hop = hp == 1;
                }
            }
            hp -= 1;
        }
        best | if best_hop { KEY_JUMP } else { 0 }
    }
}

impl Game for Spleef {
    fn elimination(&self) -> bool {
        true
    }
    fn bot_hops(&self) -> bool {
        true
    }
    fn setup(&mut self, _c: &mut Core, _room: &Room, _rng: &mut Rng) {}
    fn begin(&mut self, _c: &mut Core, room: &Room, _rng: &mut Rng) {
        self.grace = room.tick as f64 + SPLEEF_GRACE;
    }
    fn extra_in(&mut self, _c: &mut Core, room: &Room, x: &Value) {
        self.grace = x["g"].as_f64().unwrap_or(0.0);
        // (a Map of the rows by id: the last row of an id wins)
        let rows: Vec<&Value> = x["j"].as_array().map_or(vec![], |a| a.iter().collect());
        let row_of = |id: u8| rows.iter().rev().find(|r| r[0].as_f64() == Some(id as f64)).copied();
        self.air.clear();
        for p in &room.players {
            if p.body.is_none() {
                continue;
            }
            match row_of(p.id) {
                Some(r) => self.air.push((p.id, num(&r[1]), num(&r[2]), num(&r[3]), r[4].as_f64() == Some(1.0))),
                None => self.air.push((p.id, 0.0, 0.0, 0.0, false)),
            }
        }
        self.see_vel(room);
    }
    fn bot_keys(&mut self, c: &mut Core, cx: &mut Ctx, bot: &Bot, me: usize) -> Option<i64> {
        let room = cx.room;
        let p = &room.players[me];
        if p.body.is_none() || !c.in_round(p.id) {
            return None;
        }
        if room.phase == Phase::Countdown || !c.on {
            return Some(0);
        }
        let sk = bot.skill(room);
        let lv = if sk.tactics >= 2 { 2 } else if sk.tactics == 1 { 1 } else { 0 };
        let noise = sk.noise;
        let tick = room.tick as f64;
        let id = p.id;
        let cur = self.plans.iter().find(|e| e.0 == id).map(|e| (e.1, e.2));
        let keys = match cur {
            Some((k, until)) if tick < until => k,
            _ => {
                let k = self.spleef_keys(c, cx, me, lv, cur.map_or(0, |e| e.0) & !KEY_JUMP, noise);
                let until = tick + sb::EVERY[lv];
                match self.plans.iter_mut().find(|e| e.0 == id) {
                    Some(e) => {
                        e.1 = k;
                        e.2 = until;
                    }
                    None => self.plans.push((id, k, until)),
                }
                k
            }
        };
        let room = cx.room;
        if keys & KEY_JUMP == 0 && super::w3shared::hop_on(room) && self.must_hop(room, me) {
            return Some(keys | KEY_JUMP);
        }
        Some(keys)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn spleef_layers_play() {
        let p = format!("{}/maps/lmini-spleef.json", env!("CARGO_MANIFEST_DIR"));
        let d: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&p).expect("map")).expect("json");
        let s = serde_json::json!({});
        for l in ["trainee", "rookie", "regular", "elite"] {
            assert!(super::spleef_plays(&d, &s, &[l]), "{l}");
        }
        assert!(super::spleef_plays(&d, &serde_json::json!({ "rules": { "spleefRegrow": 5, "lives": 3 } }), &["elite"]));
        let mut d2 = d.clone();
        let r1 = d2["layers"][0]["tiles"][1].as_str().unwrap().to_string();
        d2["layers"][0]["tiles"][1] = serde_json::Value::from(r1.replacen('÷', "¦", 1));
        assert!(super::spleef_plays(&d2, &s, &["elite"]));
    }

    #[test]
    fn spleef_layer_hazards_play() {
        let m = |f: &str| -> serde_json::Value {
            let p = format!("{}/maps/{f}.json", env!("CARGO_MANIFEST_DIR"));
            serde_json::from_str(&std::fs::read_to_string(&p).expect("map")).expect("json")
        };
        let s = serde_json::json!({});
        for f in ["sph-ltile", "sph-lobj", "sph-lmix", "sph-tile", "sph-obj", "spw-track", "spw-ltrack"] {
            let d = m(f);
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::spleef_plays(&d, &s, &[l]), "{f} {l}");
            }
            assert!(super::spleef_plays(&d, &serde_json::json!({ "rules": { "spleefRegrow": 5, "lives": 3 } }), &["elite"]), "{f}");
        }
        for f in ["spm-lpads", "spm-own", "spm-objs", "spm-shapes", "spm-balls", "spm-props", "spm-eq"] {
            let d = m(f);
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::spleef_plays(&d, &s, &[l]), "{f} {l}");
            }
            assert!(super::spleef_plays(&d, &serde_json::json!({ "rules": { "jump": 2, "jumpHeight": 300, "boost": 2 } }), &["elite"]), "{f} jump rules");
        }
        let mut w = m("sph-lobj");
        w["links"] = serde_json::json!([{ "button": [3, 3], "targets": [[5, 5]] }]);
        assert!(super::spleef_plays(&w, &s, &["elite"]));
    }
}
