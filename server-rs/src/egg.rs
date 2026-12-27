//! Eggball (server/eggball.ts: the rules; shared/eggball.ts: the egg's numbers, its body and the spike posts). A map
//! whose mode is 'egg' gets one when it loads (Room::build): carry the egg into the end zone you score in (a goal, 1
//! point), throw it toward the pointer ({t: 'throw', x, y, seq}), catch it by coming within reach, tackle its holder (the
//! only touch that pops anyone in Eggball; a Rolling Bomb goes off instead), an enemy's catch of a throw under 3 s while
//! it still moves (POP_SPEED) pops the thrower, a throw that has touched a wall caught by a teammate in the end zone under 1.5 s is a
//! bank shot (2 points); the thrower catches their own throw once it has flown 0.35 s (SELF_PASS_TICKS). After a goal, and from the start countdown, 3 s with nobody steering, then the huddle: everyone
//! back on a random tile round the middle in their own half, the egg to a random player of the side that kicks off.
//! Loose, the egg travels in snapshots as EGG_ID; the state's `egg` says where the game is.
//! Bots: Node's room thinks for an Eggball game's bots itself (bot.ts, eggBot.ts); tb-rooms' are the bot brain's, the
//! egg on the end of each state and the holder bot's pass with the keys (eggbrain.rs).
//! Frisbee (a 'disc' map, eggball.ts's disc branches with shared/eggball.ts DISC): the same game with a disc. Its holder
//! can't move (eggPinned) and can't be popped by a touch (no tackles), must throw within the stall time (rules.ts
//! discStall, 3 s) or the disc goes to the nearest opponent; a throw that hits a wall, flies its time or slows right down
//! lands, a turnover the other side alone may pick up (`side`); you never catch your own throw; an enemy's catch is a
//! turnover too (nobody pops); a teammate's catch in the end zone scores 1 for both. Its bots (discBot.ts) are Node's own
//! thinking, not the brain's: people only (people_only). Basketball (hoop, a Party mini-game) isn't ported.
use super::*;
use crate::tb2::Hooks;

/// shared/eggball.ts EGG_ID: the loose egg's id in snapshots
pub const EGG_ID: u8 = 251;
const CAT_WALL: u32 = 0x1;
const CAT_BALL: u32 = 0x2;
const CAT_EGG: u32 = 0x20;
const CAT_EGG_POST: u32 = 0x80;
/// what stops the egg: a wall or a spike post
const EGG_STOPS: u32 = CAT_WALL | CAT_EGG_POST;
/// constants.ts PHYS.ballRadius: spawnClear's default reads the constant, not the room's
const PHYS_BALL_RADIUS: f64 = 0.475;
const TICK_RATE: f64 = 60.0;

/// shared/eggball.ts EGG's numbers, written as the TypeScript computes them (meters to tiles, the drag that keeps a
/// planck speed's loss)
fn m(meters: f64) -> f64 {
    meters * 2.5
}
fn same_damping(d: f64) -> f64 {
    d / (1.0 - d / TICK_RATE)
}
fn radius() -> f64 {
    m(0.115)
}
const DENSITY: f64 = 2.0;
const RESTITUTION: f64 = 0.6;
const FRICTION: f64 = 0.5;
fn throw_speed() -> f64 {
    m(0.5 / (2.0 * std::f64::consts::PI * 0.115 * 0.115))
}
fn throw_offset() -> f64 {
    m(0.32)
}
fn catch_dist() -> f64 {
    m(0.19 + 0.115)
}
const HOLDER_SPEED: f64 = 0.9;
const THROWER_SPEED: f64 = 0.5;
const THROWER_SLOW_TICKS: i64 = 60;
const INTERCEPT_TICKS: i64 = 3 * 60;
const INTERCEPT_SPEED: f64 = 0.45;
const POP_SPEED: f64 = 0.15;
/// Math.round(1.5 * TICK_RATE)
const BANK_TICKS: i64 = 90;
pub(crate) const SELF_PASS_TICKS: i64 = 21;
const GOAL_TICKS: i64 = 3 * 60;
/// an Eggball assist's window, pass caught to goal: capture the flag's (stats.rs ASSIST, 10 s)
const ASSIST_TICKS: i64 = 600;
/// shared/eggball.ts HOOP (Basketball): the ball's share of the map's gravity, a basket's points, a throw's speed, the
/// air's drag on it (sameDamping'd at the body)
const HOOP_GRAVITY: f64 = 0.38;
const HOOP_POINTS: u32 = 2;
const HOOP_THROW_SPEED: f64 = 9.0;
const HOOP_DAMPING: f64 = 0.12;

/// throughHoop: the ball's middle crossed a hoop's top line going down, inside its opening (the egg's half radius in)
fn through_hoop(hoops: &[(f64, f64, f64)], ax: f64, ay: f64, bx: f64, by: f64) -> bool {
    if by <= ay {
        return false;
    }
    hoops.iter().any(|&(x0, x1, y)| {
        if !(ay < y && by >= y) {
            return false;
        }
        let k = (y - ay) / (by - ay);
        let x = ax + (bx - ax) * k;
        x > x0 + radius() * 0.5 && x < x1 - radius() * 0.5
    })
}
const KICKOFF_TICKS: i64 = 5 * 60;
const HUDDLE_BACK: i64 = 10;
const HUDDLE_SIDE: i64 = 5;
fn zone_overlap() -> f64 {
    m(0.01)
}
fn post_radius() -> f64 {
    m(0.14)
}
/// shared/eggball.ts DISC: Frisbee's numbers
fn disc_radius() -> f64 {
    m(0.13)
}
const DISC_RESTITUTION: f64 = 0.2;
const DISC_FRICTION: f64 = 0.3;
fn disc_throw_speed() -> f64 {
    m(7.0)
}
/// a live throw's least speed (Eggball.caught's interception test; clutch.rs): EGG.throwSpeed * EGG.interceptSpeed
pub(crate) fn live_throw_speed() -> f64 {
    throw_speed() * INTERCEPT_SPEED
}
fn disc_throw_offset() -> f64 {
    m(0.34)
}
fn disc_catch_dist() -> f64 {
    m(0.19 + 0.13)
}
/// Math.round(1.8 * TICK_RATE)
pub(crate) const DISC_FLIGHT_TICKS: i64 = 108;
pub(crate) const DISC_LAND_SPEED: f64 = 2.0;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Phase {
    Play,
    Goal,
    Kickoff,
}

/// shared/eggball.ts EggState (GameState.egg)
#[derive(Clone, Debug)]
pub struct EggState {
    pub phase: Phase,
    pub holder: u8,
    pub thrower: u8,
    pub thrown_at: i64,
    pub until: i64,
    pub kick: u8,
    pub bounce_at: i64,
    /// Frisbee: a disc; the tick its holder must throw by; the side a loose disc after a turnover belongs to (each
    /// written once the TypeScript sets it: none before)
    pub disc: bool,
    pub stall: Option<i64>,
    pub side: Option<u8>,
    /// Basketball (the 'hoop' variant)
    pub hoop: bool,
    /// Eggball's halves (egg_halves): 0 a game without halves, 1 the first half, 2 the second (the sides switched)
    pub half: u8,
}

impl EggState {
    fn fresh() -> EggState {
        EggState { phase: Phase::Play, holder: 0, thrower: 0, thrown_at: -1_000_000_000, until: 0, kick: 0, bounce_at: 0, disc: false, stall: None, side: None, hoop: false, half: 0 }
    }
    pub fn json(&self) -> Value {
        let phase = match self.phase {
            Phase::Play => "play",
            Phase::Goal => "goal",
            Phase::Kickoff => "kickoff",
        };
        let mut v = serde_json::json!({ "phase": phase, "holder": self.holder, "thrower": self.thrower, "thrownAt": self.thrown_at, "until": self.until, "kick": self.kick, "bounceAt": self.bounce_at });
        if self.disc {
            v["disc"] = serde_json::json!(1);
        }
        if let Some(s) = self.stall {
            v["stall"] = serde_json::json!(s);
        }
        if let Some(s) = self.side {
            v["side"] = serde_json::json!(s);
        }
        if self.hoop {
            v["hoop"] = serde_json::json!(1);
        }
        if self.half != 0 {
            v["half"] = serde_json::json!(self.half);
        }
        v
    }
    /// json's fields written straight as text into an open object (statemsg.rs state_write)
    pub(crate) fn json_w(&self, o: &mut super::statemsg::Obj) {
        o.set("phase", match self.phase {
            Phase::Play => "play",
            Phase::Goal => "goal",
            Phase::Kickoff => "kickoff",
        });
        o.set("holder", &self.holder);
        o.set("thrower", &self.thrower);
        o.set("thrownAt", &self.thrown_at);
        o.set("until", &self.until);
        o.set("kick", &self.kick);
        o.set("bounceAt", &self.bounce_at);
        if self.disc {
            o.set("disc", &1);
        }
        if let Some(s) = self.stall {
            o.set("stall", &s);
        }
        if let Some(s) = self.side {
            o.set("side", &s);
        }
        if self.hoop {
            o.set("hoop", &1);
        }
        if self.half != 0 {
            o.set("half", &self.half);
        }
    }
    /// discGrabbable for a loose disc: no side, or this team's
    fn grabbable(&self, team: u8) -> bool {
        self.holder != 0 || self.side.map_or(true, |s| s == 0 || s == team)
    }
    /// highlights.ts: the egg's part of a frame's change test (phase, holder, thrower, thrownAt)
    pub fn sig(&self) -> String {
        format!(" {} {} {} {}", self.json()["phase"].as_str().unwrap_or(""), self.holder, self.thrower, self.thrown_at)
    }
}

impl Egg {
    /// the spike posts' shapes (the Rust brain's Eggball walls on a multi-layer map, brain_rs/s2_egg.rs)
    pub fn post_shapes(&self) -> &[i32] {
        &self.posts
    }
}
/// a map's egg (an Eggball instance)
pub struct Egg {
    pub st: EggState,
    /// its body and shape, and the spike posts' shapes
    pub h: i32,
    pub sh: i32,
    /// its mass (the facade's getMass: planck's Circle.computeMass, in doubles): a Ground Pound's shove, gravity.rs
    pub mass: f64,
    /// its linear damping (the facade's cache keeps it for the bands' push, belts.rs: b.getLinearDamping())
    damping: f64,
    posts: Vec<i32>,
    /// the posts' bodies and where they stand (the facade knows a static body's place from its creation)
    post_at: Vec<(i32, f64, f64)>,
    spot: (f64, f64),
    /// the last throw is still in the air; it touched a wall or a post since; it has been out of the thrower's reach
    /// (Basketball's own catch-back rule: Eggball's is self_pass)
    in_flight: bool,
    bounced: bool,
    clear: bool,
    dead: bool,
    /// egg-self-pass: the least ticks a throw flies before its thrower may catch it (SELF_PASS_TICKS; a test plants
    /// others)
    pub(crate) self_pass: i64,
    /// throws asked for, in the order first asked (a Map): who, the way, the input tick to throw on (0: at once)
    pub(crate) wants: Vec<(u8, (f64, f64), crate::ticknum::Num)>,
    /// who's on a huddle tile for this countdown (id and team)
    lined: Vec<(u8, u8)>,
    /// huddle tiles handed out this time
    taken: Vec<(f64, f64)>,
    /// Frisbee (a 'disc' map); its stall time (discStallTicks)
    pub disc: bool,
    stall_ticks: i64,
    /// Basketball (a 'hoop' Party mini-game's ball: the egg falling slowly on a gravity map, scored through a hoop);
    /// where the loose ball was last tick
    pub hoop: bool,
    was: Option<(f64, f64)>,
    /// the stats' possession (egg_count_give): the last to hold it (id, team; None after a goal or at the start), the
    /// teammate whose pass the holder caught and when (an assist's), the side that kicked off the first half
    poss: Option<(u8, u8)>,
    pass_from: Option<(u8, i64)>,
    first_kick: u8,
}

/// the room's Eggball side: the map's egg, and what outlives a map (per player)
#[derive(Default)]
pub struct Eggs {
    pub egg: Option<Egg>,
    /// each person's newest input tick played (Player.ack, net.rs egg_ack): a throw waits for its tick
    acks: Vec<(u8, crate::ticknum::Num)>,
    /// overtime's answer (eggot.rs)
    pub(crate) ot: super::eggot::EggOt,
    /// added time (eggadd.rs)
    pub(crate) add: super::eggadd::EggAdd,
}

/// shared/eggball.ts unit: a unit vector, or None for nothing usable
pub(crate) fn unit(x: f64, y: f64) -> Option<(f64, f64)> {
    if !x.is_finite() || !y.is_finite() {
        return None;
    }
    let l = js_hypot(x, y);
    (l > 1e-6).then(|| (x / l, y / l))
}

/// the egg body and the spike posts as createEgg and addEggPosts make them on a new map's world (the facade's calls in
/// its order, right after the mars balls), and their shape table entries; None for a map that isn't Eggball's
impl Egg {
    /// the last throw is still in the air (clutch.rs)
    pub(crate) fn in_flight(&self) -> bool {
        self.in_flight
    }
    /// (eggot.rs's tests: a throw in the air)
    #[cfg(test)]
    pub(crate) fn test_set_flight(&mut self, on: bool) {
        self.in_flight = on;
    }
    /// Frisbee's stall time now (eggball.ts discStallTicks, read live): a host's change (moderules.rs)
    pub(crate) fn live_stall(&mut self, ticks: i64) {
        self.stall_ticks = ticks;
    }
}

pub(crate) fn create(w: i32, map: &Value, grid: &[Vec<char>], obj_spikes: &[(f64, f64)], shapes: &mut Vec<Value>, stall_ticks: i64) -> Option<Egg> {
    create_on(w, map, grid, &[], obj_spikes, shapes, stall_ticks)
}
/// a multi-layer map's egg (layers.rs): its spot the first egg tile of any layer, the ground's first (the features'
/// order, `features.find(type 'egg')`), its body and spike posts on the ground (`ups`: the layers above's grids)
pub(crate) fn create_on(w: i32, map: &Value, grid: &[Vec<char>], ups: &[Vec<Vec<char>>], obj_spikes: &[(f64, f64)], shapes: &mut Vec<Value>, stall_ticks: i64) -> Option<Egg> {
    // (and Basketball, a mini-game played with the egg: miniOf(def).egg 'hoop', shared/minis groupF)
    let hoop = map["mode"].as_str() == Some("mini") && map["mini"].as_str() == Some("hoops");
    let disc = match map["mode"].as_str() {
        Some("egg") => false,
        Some("disc") => true,
        _ if hoop => false,
        _ => return None,
    };
    // (the egg tile's middle, else the map's)
    let mut spot = (grid[0].len() as f64 / 2.0, grid.len() as f64 / 2.0);
    'find: for (y, row) in std::iter::once(grid).chain(ups.iter().map(|g| g.as_slice())).flat_map(|g| g.iter().enumerate()) {
        for (x, &c) in row.iter().enumerate() {
            if c == 'e' {
                spot = (x as f64 + 0.5, y as f64 + 0.5);
                break 'find;
            }
        }
    }
    // (createEgg: a disc with DISC's numbers)
    let r = if disc { disc_radius() } else { radius() };
    let (friction, restitution, damping) = if disc { (DISC_FRICTION, DISC_RESTITUTION, same_damping(0.5)) } else { (FRICTION, RESTITUTION, same_damping(0.75)) };
    // (HOOP: its own drag, and a share of the map's gravity: a slow, floaty arc)
    let (damping, gs) = if hoop { (same_damping(HOOP_DAMPING), HOOP_GRAVITY) } else { (damping, 1.0) };
    let mass = DENSITY * std::f64::consts::PI * r * r;
    let inertia = mass * (0.5 * r * r + 0.0);
    // (dynamic, bullet, no sleep; planck's empty mass, then the circle's def (pre-solve on), shape and mass)
    let (h, sh) = unsafe {
        let h = crate::tb2::tb_body_create(w, 2, spot.0 as f32, spot.1 as f32, 0.0, damping as f32, same_damping(0.5) as f32, gs as f32, 2);
        crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
        crate::tb2::tb_def(DENSITY as f32, friction as f32, restitution as f32, CAT_EGG as i32, EGG_STOPS as i32, 0, 18);
        let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, r as f32);
        crate::tb2::tb_shape_set_fast(sh, 1);
        crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
        (h, sh)
    };
    shapes.push(serde_json::json!({ "h": sh, "body": h, "type": "dynamic", "bullet": true, "kind": "egg", "id": null, "friction": friction, "restitution": restitution, "sensor": false, "fast": true, "round": true, "shape": "circle", "radius": r, "edge": null }));
    // a post on every spike, in the map's order (a static body each; solid for the egg only): the tiles', then the free
    // spikes' on the ground at their exact points (addEggPosts reads the features, objects.ts objFeatures after the
    // tiles'; a black hole is a spike feature of its own kind, rolled over)
    let (mut posts, mut post_at) = (vec![], vec![]);
    let tiles = grid.iter().enumerate().flat_map(|(y, row)| row.iter().enumerate().filter(|(_, &c)| c == '*').map(move |(x, _)| (x as f64 + 0.5, y as f64 + 0.5)));
    for (cx, cy) in tiles.chain(obj_spikes.iter().copied()) {
        let (ph, ps) = unsafe {
            let ph = crate::tb2::tb_body_create(w, 0, cx as f32, cy as f32, 0.0, 0.0, 0.0, 1.0, 1);
            crate::tb2::tb_def(0.0, 0.5, 0.2, CAT_EGG_POST as i32, CAT_EGG as i32, 0, 0);
            (ph, crate::tb2::tb_shape_circle(ph, 0.0, 0.0, post_radius() as f32))
        };
        shapes.push(serde_json::json!({ "h": ps, "body": ph, "type": "static", "bullet": false, "kind": "eggpost", "id": null, "friction": 0.5, "restitution": 0.2, "sensor": false, "fast": false, "round": true, "shape": "circle", "radius": post_radius(), "edge": null }));
        posts.push(ps);
        post_at.push((ph, cx, cy));
    }
    let mut st = EggState::fresh();
    st.disc = disc;
    st.hoop = hoop;
    Some(Egg { st, h, sh, mass, damping, posts, post_at, spot, in_flight: false, bounced: false, clear: false, dead: false, self_pass: SELF_PASS_TICKS, wants: vec![], lined: vec![], taken: vec![], disc, stall_ticks, hoop, was: None, poss: None, pass_from: None, first_kick: 0 })
}

/// a ray through the world, its callback taking the shapes of these categories (the rest passed through, -1) and
/// clipping the ray at each, as planck's rayCast callbacks here do: every hit taken, in the order the module reports them
struct EggRay {
    sim: *const Sim,
    egg_sh: i32,
    posts: *const Vec<i32>,
    mask: u32,
    hits: Vec<(f64, f64, f64, f64, f64)>,
}
impl Hooks for EggRay {
    fn presolve(&mut self, _w: i32, _a: i32, _b: i32) -> i32 {
        crate::tb2::PS_ENABLE
    }
    fn precont(&mut self, _w: i32, _a: i32, _b: i32, _px: f32, _py: f32, _nx: f32, _ny: f32) -> bool {
        true
    }
    fn ray(&mut self, s: i32, px: f32, py: f32, nx: f32, ny: f32, fr: f32) -> f32 {
        // (the fixture's filter category: the egg's, a post's, a wall's, a ball's; nothing else stops it)
        let sim = unsafe { &*self.sim };
        let cat = if s == self.egg_sh {
            CAT_EGG
        } else if unsafe { &*self.posts }.contains(&s) {
            CAT_EGG_POST
        } else {
            // (CAT_WALL: every body of kind 'wall' but a hole's core, sim.rs cat_wall; rust-minimaps)
            match sim.shapes.get(s as usize).and_then(|x| x.as_ref()).map(|x| x.kind) {
                Some(crate::sim::Kind::Ball) => CAT_BALL,
                Some(crate::sim::Kind::Wall) => CAT_WALL,
                Some(_) if sim.cat_walls.contains(&s) || sim.sub_walls.contains(&s) => CAT_WALL,
                // (a ball pit's rim: CAT_RIM is 0x80, the posts' bit, so the throw stops at it as at a post; pit.rs)
                Some(_) if sim.pit_rims.contains(&s) => CAT_EGG_POST,
                _ => 0,
            }
        };
        if cat & self.mask == 0 {
            return -1.0;
        }
        self.hits.push((fr as f64, px as f64, py as f64, nx as f64, ny as f64));
        fr
    }
    fn query(&mut self, _s: i32) -> bool {
        true
    }
}

impl Egg {
    /// the posts' places in the world's books (Sim::from_setup knows a static body's place only from a step's read)
    pub(crate) fn place_posts(&self, sim: &mut Sim) {
        for &(h, x, y) in &self.post_at {
            let b = &mut sim.bodies[h as usize];
            b.px = x;
            b.py = y;
        }
        // (and the egg's own damping)
        sim.bodies[self.h as usize].damping = self.damping;
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// eggball.ts's mode for the records, the vote's rematch and the featured day: the map's
    pub(crate) fn mode_name(&self) -> &'static str {
        if self.rally.puck.is_some() {
            "rally"
        } else if self.infect.is_some() {
            "infect"
        } else if self.trails.is_some() {
            "trails"
        } else if self.knock.is_some() {
            "knock"
        } else if self.mini.is_some() {
            "mini"
        } else if self.race.is_some() {
            "race"
        } else if let Some(e) = self.eggs.egg.as_ref() {
            if e.disc { "disc" } else { "egg" }
        } else if self.nf {
            "nf"
        } else {
            "ctf"
        }
    }
    /// a people-only room: no bots on a team and none voted on. A For fun card of a mode whose bots nothing here
    /// thinks for (all but Eggball's, eggbrain.rs) goes only to such a room (funvote.rs).
    pub(crate) fn people_room(&self) -> bool {
        self.next.bots_off && !self.players.iter().any(|p| p.bot.is_some() && p.team != 0)
    }
    /// net.rs: a person's newest input tick played this tick (Room.inputTick's p.ack)
    pub fn egg_ack(&mut self, id: u8, ack: crate::ticknum::Num) {
        match self.eggs.acks.iter_mut().find(|a| a.0 == id) {
            Some(a) => a.1 = ack,
            None => self.eggs.acks.push((id, ack)),
        }
    }
    /// a person's newest input tick played (0: none yet; Dodgeball's throws wait for it too, dodge.rs)
    pub(crate) fn egg_ack_of(&self, id: u8) -> crate::ticknum::Num {
        self.eggs.acks.iter().find(|a| a.0 == id).map_or(crate::ticknum::Num::ZERO, |a| a.1)
    }
    /// hoopsOf then hoopsFor(team): each run of end zone tiles side by side in a row is one hoop's opening (x0, x1, its
    /// top y); the ones `team` scores in: the other team's, and neutral ones
    fn egg_hoops_for(&self, team: u8) -> Vec<(f64, f64, f64)> {
        let mut cells: Vec<(i64, i64, u8)> = self.feats.iter().filter(|f| f.kind == FeatKind::Endzone).map(|f| (f.x as i64, f.y as i64, f.team as u8)).collect();
        cells.sort_by(|a, b| a.1.cmp(&b.1).then(a.0.cmp(&b.0)));
        let mut out: Vec<(i64, i64, i64, u8)> = vec![];
        for (x, y, t) in cells {
            match out.last_mut() {
                Some(l) if l.2 == y && l.1 == x && l.3 == t => l.1 = x + 1,
                _ => out.push((x, x + 1, y, t)),
            }
        }
        out.into_iter().filter(|h| h.3 == 0 || h.3 != team).map(|h| (h.0 as f64, h.1 as f64, h.2 as f64)).collect()
    }
    /// a player left: their per-player Eggball notes go (the TypeScript's are on the Player object)
    pub(crate) fn egg_forget(&mut self, id: u8) {
        self.eggs.acks.retain(|a| a.0 != id);
    }
    /// Eggball.speedScale: a little slower holding the egg, half speed for a second after a throw (None: no egg)
    pub(crate) fn egg_speed_scale(&self, id: u8) -> Option<f64> {
        let e = self.eggs.egg.as_ref()?;
        // (Frisbee: no slow after a throw; the holder doesn't move at all: egg_pinned)
        if e.st.disc {
            return Some(1.0);
        }
        if e.st.holder == id {
            return Some(HOLDER_SPEED);
        }
        // (eggThrowEase: the thrower, not holding it, under a second since the throw)
        let since = self.tick as i64 - e.st.thrown_at;
        Some(if e.st.thrower == id && (0..THROWER_SLOW_TICKS).contains(&since) { THROWER_SPEED } else { 1.0 })
    }
    /// eggFrozen: the pause after a goal and the huddle, nobody steers
    pub(crate) fn egg_frozen(&self) -> bool {
        // (a predictor's: the page's answer, predict_egg.rs)
        if let Some(v) = self.pred_egg_frozen() {
            return v;
        }
        self.eggs.egg.as_ref().map_or(false, |e| matches!(e.st.phase, Phase::Goal | Phase::Kickoff) && (self.tick as i64) < e.st.until)
    }
    /// eggPinned: Frisbee's holder in play can't move (held still every tick)
    pub(crate) fn egg_pinned(&self, id: u8) -> bool {
        if let Some(v) = self.pred_egg_pinned(id) {
            return v;
        }
        self.eggs.egg.as_ref().map_or(false, |e| e.st.disc && e.st.holder == id && e.st.phase == Phase::Play)
    }
    /// the state's `egg`
    /// egg_state written straight as text under "egg" (statemsg.rs state_write)
    pub(crate) fn egg_state_w(&self, s: &mut super::statemsg::Obj) {
        if let Some(e) = self.eggs.egg.as_ref() {
            s.obj("egg", |o| {
                e.st.json_w(o);
                self.egg_ot_w(o);
                self.egg_add_w(o);
            });
        }
    }
    pub(crate) fn egg_state(&self) -> Option<Value> {
        // (and overtime's answer, eggot.rs)
        self.eggs.egg.as_ref().map(|e| {
            let mut v = e.st.json();
            self.egg_ot_json(&mut v);
            // (and added time, eggadd.rs)
            self.egg_add_json(&mut v);
            v
        })
    }
    /// Eggball.snap: the loose egg's snapshot record (id, x, y, vx, vy, w), none while it's off the field or held
    pub(crate) fn egg_snap(&self) -> Option<(u8, f64, f64, f64, f64, f64)> {
        let e = self.eggs.egg.as_ref()?;
        let b = self.sim.body(e.h);
        b.active.then_some((EGG_ID, b.px, b.py, b.vx, b.vy, b.w))
    }
    /// heldTick: the egg stopped with every other dynamic body (its place in the body list: after the balls)
    pub(crate) fn egg_still(&mut self) {
        if let Some(h) = self.eggs.egg.as_ref().map(|e| e.h) {
            self.sim.set_velocity(h, 0.0, 0.0);
            self.sim.set_angular_velocity(h, 0.0);
        }
    }
    /// the 'throw' message: the holder's throw toward (x, y), on their input tick `seq` (0: at once)
    pub(crate) fn egg_want_throw(&mut self, id: u8, x: f64, y: f64, seq: crate::ticknum::Num) {
        let Some(e) = self.eggs.egg.as_mut() else { return };
        let Some(d) = unit(x, y) else { return };
        if id != e.st.holder {
            return;
        }
        match e.wants.iter_mut().find(|w| w.0 == id) {
            Some(w) => {
                w.1 = d;
                w.2 = seq;
            }
            None => e.wants.push((id, d, seq)),
        }
    }
    /// the egg's touches that began in this step (the begin-contact listener): a wall or a post since the throw
    pub(crate) fn egg_touches(&mut self) {
        let Some(e) = self.eggs.egg.as_ref() else { return };
        let sh = e.sh;
        let hit = self.sim.touches.iter().any(|t| {
            let crate::sim::Touch::Begin(a, b) = *t;
            let other = if a == sh { b } else if b == sh { a } else { return false };
            // (EGG_STOPS: every fixture of a wall's category, as the throw's ray reads them (sim.rs cat_wall): also a one-way
            // wall's edge, a gravity map's crumbling floor, a Sitter block, loops, grind rails, kickers and a stair's back
            // edge, layers.rs)
            e.posts.contains(&other) || self.sitter_shape(other) || self.sim.cat_wall(other)
        });
        // (each touch calls wallHit; the first does all it can)
        if hit {
            self.egg_wall_hit();
        }
    }
    /// Eggball.wallHit: any touch counts (a teammate's catch in the zone is a bank shot; Basketball's thrower may catch it back);
    /// bounceAt, the first touch of the throw in the air, lights the egg up on the page
    fn egg_wall_hit(&mut self) {
        let t = self.tick as i64;
        let e = self.eggs.egg.as_mut().unwrap();
        e.bounced = true;
        // (Frisbee: a throw that hits a wall is dead)
        if e.disc && e.in_flight && e.st.holder == 0 {
            e.dead = true;
        }
        if !e.in_flight || e.st.holder != 0 || e.st.bounce_at != 0 {
            return;
        }
        e.st.bounce_at = t;
    }
    /// a new game, or the lobby: the egg loose on its spot
    pub(crate) fn egg_reset(&mut self) {
        let Some(e) = self.eggs.egg.as_mut() else { return };
        e.st = EggState::fresh();
        e.st.disc = e.disc;
        e.st.hoop = e.hoop;
        e.was = None;
        e.dead = false;
        let spot = e.spot;
        self.egg_place(spot.0, spot.1, 0.0, 0.0);
        let e = self.eggs.egg.as_mut().unwrap();
        e.in_flight = false;
        e.lined.clear();
        e.wants.clear();
    }

    /// Eggball.place: on the field, here, at this speed, not turning
    fn egg_place(&mut self, x: f64, y: f64, vx: f64, vy: f64) {
        let h = self.eggs.egg.as_ref().unwrap().h;
        self.sim.set_active(h, true);
        self.sim.set_transform(h, x, y, 0.0);
        self.sim.set_velocity(h, vx, vy);
        self.sim.set_angular_velocity(h, 0.0);
    }
    /// body.setActive(false) on the egg: off the field (planck ends the touches of a body it switches off)
    fn egg_off(&mut self) {
        let (h, sh) = { let e = self.eggs.egg.as_ref().unwrap(); (e.h, e.sh) };
        if self.sim.body(h).active {
            self.sim.contacts.retain(|_, c| c.sa != sh && c.sb != sh);
        }
        self.sim.set_active(h, false);
    }
    fn egg_event(&mut self, how: &'static str, id: u8, by: Option<u8>) {
        self.events.push(Event::Egg { how, id, by });
    }
    fn egg_counting(&self) -> bool {
        self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME
    }
    fn egg_pos(&self, i: usize) -> (f64, f64) {
        let b = self.sim.body(self.players[i].h);
        (b.px, b.py)
    }

    /// Eggball.beforeStep: the throws asked for, each on its input tick
    pub(crate) fn egg_before_step(&mut self) {
        // (a bot holder's pass, eggBotThrow every 4 ticks: the brain's, eggbrain.rs)
        self.egg_brain_pass();
        let Some(e) = self.eggs.egg.as_ref() else { return };
        let wants = e.wants.clone();
        for (id, d, seq) in wants {
            let pi = self.idx(id);
            if pi.is_some() {
                let holder = self.eggs.egg.as_ref().unwrap().st.holder;
                if crate::ticknum::throw_waits(seq, self.egg_ack_of(id), crate::ticknum::rate(self)) && id == holder {
                    continue;
                }
            }
            self.eggs.egg.as_mut().unwrap().wants.retain(|w| w.0 != id);
            if let Some(i) = pi {
                self.egg_throw(i, d);
            }
        }
    }

    /// Eggball.afterStep: catches, goals, and the goal pause's and the huddle's clocks
    pub(crate) fn egg_after_step(&mut self) {
        if self.eggs.egg.is_none() || self.phase == PHASE_ENDED {
            return;
        }
        // (added time: the ticks the egg was not live, eggadd.rs; half time: the sides switch, egg_half_time)
        self.egg_add_count();
        self.egg_half_time();
        if self.egg_counting() && self.egg_ball() {
            for p in self.players.iter_mut().filter(|p| p.team != 0 && !p.ext.stats.egg) {
                p.ext.stats.egg = true;
            }
        }
        // (overtime's answer: its clock, the egg lost; eggot.rs)
        if self.egg_ot_tick() {
            return;
        }
        let t = self.tick as i64;
        let phase = self.eggs.egg.as_ref().unwrap().st.phase;
        if self.phase == PHASE_COUNTDOWN && phase == Phase::Play {
            self.egg_pregame();
        } else if self.phase == PHASE_COUNTDOWN {
            // (joined during the countdown: to a huddle tile too, not their spawn)
            let lined = self.eggs.egg.as_ref().unwrap().lined.clone();
            let late: Vec<u8> = self.players.iter().filter(|p| p.team != 0 && p.alive && p.h >= 0 && !lined.contains(&(p.id, p.team))).map(|p| p.id).collect();
            for id in late {
                if let Some(k) = self.idx(id) {
                    self.egg_put(k, false);
                }
            }
        }
        let st = self.eggs.egg.as_ref().unwrap().st.clone();
        if st.phase == Phase::Goal && t >= st.until && self.phase != PHASE_COUNTDOWN {
            self.egg_huddle();
        } else if st.phase == Phase::Kickoff && t >= st.until {
            self.egg_play();
        }
        let st = self.eggs.egg.as_ref().unwrap().st.clone();
        let h = (st.holder != 0).then(|| self.idx(st.holder)).flatten();
        if st.phase != Phase::Play {
            // (the holder left or went to watch during the pause or the huddle: a teammate takes it)
            if st.holder != 0 && h.map_or(true, |k| self.players[k].team == 0) {
                self.egg_hand_on(st.kick, None);
            }
            return;
        }
        if st.holder != 0 {
            let ok = h.map_or(false, |k| { let p = &self.players[k]; p.alive && p.h >= 0 && p.team != 0 });
            if !ok {
                // (a holder still waiting to respawn when play started)
                let at = h.filter(|&k| self.players[k].alive && self.players[k].h >= 0).map(|k| self.egg_pos(k));
                let spot = self.eggs.egg.as_ref().unwrap().spot;
                let (x, y) = at.unwrap_or(spot);
                let from = h.map(|k| self.players[k].id);
                self.egg_drop(x, y, from);
                return;
            }
            let k = h.unwrap();
            // (every tick the egg is held, and the players list doesn't read the counts: no mark, msgs.rs ExtCell)
            if self.egg_counting() {
                self.players[k].ext.quiet().stats.hold_ticks += 1;
            }
            // (usage: each player's side's holding time while they're on it, the same ticks as hold_ticks; Eggball only)
            if self.egg_counting() && self.egg_ball() {
                let team = self.players[k].team;
                for p in self.players.iter_mut().filter(|p| p.team == team && !p.spare) {
                    p.ext.quiet().stats.team_hold_ticks += 1;
                }
            }
            // (Frisbee: you score by catching a pass in the zone, not by carrying it in; hold it too long and it's theirs)
            if self.eggs.egg.as_ref().unwrap().disc {
                if st.stall.map_or(false, |s| s != 0 && t >= s) {
                    self.egg_stall_out(k);
                }
                return;
            }
            // (Basketball: a basket is the ball dropping through the hoop, never a carry)
            if self.eggs.egg.as_ref().unwrap().hoop {
                self.eggs.egg.as_mut().unwrap().was = None;
                return;
            }
            if self.egg_in_goal(k) {
                let team = self.players[k].team;
                self.egg_goal(team, 1, vec![k]);
            }
            return;
        }
        let e = self.eggs.egg.as_ref().unwrap();
        if !self.sim.body(e.h).active {
            return;
        }
        let (ex, ey) = { let b = self.sim.body(e.h); (b.px, b.py) };
        // (Basketball: the loose ball dropping down through a hoop is a basket for the last thrower's team; not through
        // your own team's hoop)
        if e.hoop {
            let w = e.was;
            self.eggs.egg.as_mut().unwrap().was = Some((ex, ey));
            if let (Some(w), Some(k)) = (w, self.idx(st.thrower)) {
                let team = self.players[k].team;
                if team != 0 && through_hoop(&self.egg_hoops_for(team), w.0, w.1, ex, ey) {
                    self.eggs.egg.as_mut().unwrap().was = None;
                    self.egg_goal(team, HOOP_POINTS, vec![k]);
                    return;
                }
            }
        }
        let e = self.eggs.egg.as_ref().unwrap();
        // (Frisbee: a throw that hit a wall, flew its time or slowed right down lands: a turnover)
        let disc = e.disc;
        if disc && e.in_flight {
            let (vx, vy) = { let b = self.sim.body(e.h); (b.vx, b.vy) };
            let since = t - st.thrown_at;
            if e.dead || since >= DISC_FLIGHT_TICKS || (since > 6 && js_hypot(vx, vy) < DISC_LAND_SPEED) {
                let thrower = self.idx(st.thrower);
                let side = thrower.map_or(0, |k| if self.players[k].team != 0 { 3 - self.players[k].team } else { 0 });
                self.egg_drop_side(ex, ey, thrower.map(|k| self.players[k].id), side);
                return;
            }
        }
        let cd = catch_dist();
        let r = if disc { disc_catch_dist() } else { cd };
        let (mut best, mut bd) = (None, r * r);
        for k in 0..self.players.len() {
            let p = &self.players[k];
            // (a multi-layer map: the egg stays on the ground, so only balls there catch it, layers.rs)
            if !p.alive || p.h < 0 || p.team == 0 || self.floor_of(k) != 0 {
                continue;
            }
            // (Frisbee: never your own throw; a loose disc after a turnover is the other team's to pick up)
            if disc {
                let e = self.eggs.egg.as_ref().unwrap();
                if e.in_flight && p.id == e.st.thrower {
                    continue;
                }
                if !e.in_flight && !e.st.grabbable(p.team) {
                    continue;
                }
            }
            let (qx, qy) = self.egg_pos(k);
            let d = (qx - ex) * (qx - ex) + (qy - ey) * (qy - ey);
            // (the thrower: Eggball's own throw once it has flown e.self_pass ticks, egg-self-pass; Basketball's not
            // before it's been out of their reach, or touched a wall)
            let e = self.eggs.egg.as_mut().unwrap();
            if p.id == e.st.thrower && e.in_flight && !e.hoop {
                if t - e.st.thrown_at < e.self_pass {
                    continue;
                }
            } else if p.id == e.st.thrower && e.in_flight && !e.clear {
                if d >= cd * cd {
                    e.clear = true;
                } else if !e.bounced {
                    continue;
                }
            }
            if d < bd {
                bd = d;
                best = Some(k);
            }
        }
        if let Some(k) = best {
            self.egg_caught(k);
        }
    }

    /// Eggball.touch: an enemy touch involving the egg's holder in play pops the holder (a Rolling Bomb goes off
    /// instead and they keep it); the room's own touch rules never apply in Eggball
    pub(crate) fn egg_touch(&mut self, a: usize, b: usize) {
        let st = &self.eggs.egg.as_ref().unwrap().st;
        // (Frisbee: no tackles; the holder can't be popped by anyone)
        if st.disc {
            return;
        }
        let id = st.holder;
        let (pa, pb) = (&self.players[a], &self.players[b]);
        if id == 0 || st.phase != Phase::Play || (pa.id != id && pb.id != id) || pa.team == pb.team || !pa.alive || !pb.alive {
            return;
        }
        let (h, o) = if pa.id == id { (a, b) } else { (b, a) };
        if self.has_bomb(h) {
            self.blast(h);
            return;
        }
        self.pop(h, Some(o), "tag", None);
    }

    /// Eggball.onPop: the holder popped (or left) in play: whoever tagged them takes it, else it falls where they were;
    /// through the pause and the huddle a holder keeps it (leaving hands it on)
    pub(crate) fn egg_on_pop(&mut self, i: usize, cause: &'static str, by: Option<usize>) {
        let Some(e) = self.eggs.egg.as_ref() else { return };
        let id = self.players[i].id;
        if e.st.holder != id {
            return;
        }
        if e.st.phase != Phase::Play {
            if cause == "leave" {
                let team = self.players[i].team;
                self.egg_hand_on(team, Some(id));
            }
            return;
        }
        if self.egg_counting() && cause != "leave" {
            self.players[i].ext.stats.drops += 1;
        }
        // (overtime's answer: the answering holder popped loses it, eggot.rs)
        if cause != "leave" {
            self.egg_ot_popped(i);
        }
        // (Frisbee: it falls where they were, the other team's to pick up)
        if self.eggs.egg.as_ref().unwrap().disc {
            let at = if self.players[i].h >= 0 { self.egg_pos(i) } else { self.eggs.egg.as_ref().unwrap().spot };
            let team = self.players[i].team;
            self.egg_drop_side(at.0, at.1, Some(id), if team != 0 { 3 - team } else { 0 });
            return;
        }
        if let Some(b) = by {
            let (q, p) = (&self.players[b], &self.players[i]);
            if q.alive && q.h >= 0 && q.team != p.team && q.team != 0 && (cause == "tag" || cause == "hunter") {
                self.egg_give(b, "tackle", Some(id));
                return;
            }
        }
        let at = if self.players[i].h >= 0 { self.egg_pos(i) } else { self.eggs.egg.as_ref().unwrap().spot };
        self.egg_drop(at.0, at.1, Some(id));
    }

    /// Eggball.give: it's theirs now (how they got it), off the field
    fn egg_give(&mut self, i: usize, how: &'static str, by: Option<u8>) {
        let id = self.players[i].id;
        let t = self.tick as i64;
        let disc = {
            let e = self.eggs.egg.as_mut().unwrap();
            e.st.holder = id;
            e.st.bounce_at = 0;
            e.in_flight = false;
            e.dead = false;
            // (Frisbee: the stall count starts, from the kickoff once play starts: egg_play)
            if e.disc {
                e.st.side = Some(0);
                e.st.stall = Some(if e.st.phase == Phase::Play { t + e.stall_ticks } else { 0 });
            }
            e.disc
        };
        if disc && self.players[i].h >= 0 {
            let h = self.players[i].h;
            self.sim.set_velocity(h, 0.0, 0.0);
        }
        self.egg_off();
        if self.egg_counting() && how != "kickoff" {
            self.players[i].ext.stats.grabs += 1;
        }
        self.egg_count_give(i, how, by);
        self.egg_event(how, id, by);
    }
    fn egg_count_give(&mut self, i: usize, how: &'static str, by: Option<u8>) {
        let (id, team) = (self.players[i].id, self.players[i].team);
        let t = self.tick as i64;
        // (Eggball only: Frisbee and Basketball count none of it, so their rows and results stay as they were)
        let count = self.egg_counting() && self.sandbox.is_none() && how != "kickoff" && self.egg_ball();
        let e = self.eggs.egg.as_mut().unwrap();
        let last = e.poss.replace((id, team));
        e.pass_from = match (how, by) {
            ("pass", Some(b)) if count && last.map_or(false, |l| l.0 == b && l.1 == team) => Some((b, t)),
            _ => None,
        };
        let Some((lid, lteam)) = last.filter(|l| count && l.1 != team && l.1 != 0 && team != 0) else { return };
        if let Some(k) = self.idx(lid).filter(|&k| self.players[k].team == lteam) {
            self.players[k].ext.stats.turnovers += 1;
        }
        if matches!(how, "tackle" | "intercept" | "catch") && by == Some(lid) {
            self.players[i].ext.stats.takeaways += 1;
        }
    }
    /// Eggball.drop: loose here, still
    fn egg_drop(&mut self, x: f64, y: f64, from: Option<u8>) {
        self.egg_drop_side(x, y, from, 0)
    }
    /// (Frisbee: the side a loose disc belongs to)
    fn egg_drop_side(&mut self, x: f64, y: f64, from: Option<u8>, side: u8) {
        {
            let e = self.eggs.egg.as_mut().unwrap();
            e.st.holder = 0;
            e.st.bounce_at = 0;
            e.in_flight = false;
            e.dead = false;
            if e.disc {
                e.st.stall = Some(0);
                e.st.side = Some(side);
            }
        }
        self.egg_place(x, y, 0.0, 0.0);
        if let Some(f) = from {
            self.egg_event("drop", f, None);
        }
    }
    /// Eggball.throwEgg: from just in front of the thrower (the face of a wall when one is closer), at the throw's speed
    fn egg_throw(&mut self, i: usize, d: (f64, f64)) {
        let st = &self.eggs.egg.as_ref().unwrap().st;
        let p = &self.players[i];
        if st.holder != p.id || st.phase != Phase::Play || self.phase == PHASE_COUNTDOWN || !p.alive || p.h < 0 {
            return;
        }
        let id = p.id;
        let from = self.egg_pos(i);
        let (x, y) = self.egg_throw_start(from, d);
        let t = self.tick as i64;
        if self.eggs.egg.as_ref().unwrap().disc {
            let e = self.eggs.egg.as_mut().unwrap();
            e.st.holder = 0;
            e.st.thrower = id;
            e.st.thrown_at = t;
            e.in_flight = true;
            e.bounced = false;
            e.dead = false;
            e.st.stall = Some(0);
            e.st.side = Some(0);
            e.clear = false;
            e.st.bounce_at = 0;
            let sp = disc_throw_speed();
            self.egg_place(x, y, d.0 * sp, d.1 * sp);
            self.egg_event("throw", id, None);
            return;
        }
        {
            let e = self.eggs.egg.as_mut().unwrap();
            e.st.holder = 0;
            e.st.thrower = id;
            e.st.thrown_at = t;
            e.in_flight = true;
            e.bounced = false;
            e.dead = false;
            // (it starts just outside the thrower's reach, so they could catch it straight back; from a wall's face,
            // inside it)
            e.clear = js_hypot(x - from.0, y - from.1) >= catch_dist();
            e.st.bounce_at = 0;
        }
        let sp = if self.eggs.egg.as_ref().unwrap().hoop { HOOP_THROW_SPEED } else { throw_speed() };
        self.egg_place(x, y, d.0 * sp, d.1 * sp);
        self.egg_event("throw", id, None);
    }
    /// a ray from p1 to p2 through the room's world, its hits on shapes of these categories in the module's order
    fn egg_ray(&mut self, p1: (f64, f64), p2: (f64, f64), mask: u32) -> Vec<(f64, f64, f64, f64, f64)> {
        let e = self.eggs.egg.as_ref().unwrap();
        let mut ray = EggRay { sim: &self.sim, egg_sh: e.sh, posts: &e.posts, mask, hits: vec![] };
        let me: *mut EggRay = &mut ray;
        crate::tb2::set_hooks(me as *mut dyn Hooks);
        unsafe { crate::tb2::tb_world_raycast(self.sim.w, p1.0 as f32, p1.1 as f32, (p2.0 - p1.0) as f32, (p2.1 - p1.1) as f32, -1, -1) };
        // (the callback wrote through the hooks pointer: taken back through it)
        let hits = unsafe { std::mem::take(&mut (*me).hits) };
        // (the room's physics hooks back)
        let sim: *mut Sim = &mut self.sim;
        crate::tb2::set_hooks(sim as *mut dyn Hooks);
        crate::tb2::rethrow();
        hits
    }
    /// shared/eggball.ts eggThrowStart: just in front of the thrower; against a wall, at the wall's face
    pub(crate) fn egg_throw_start(&mut self, c: (f64, f64), d: (f64, f64)) -> (f64, f64) {
        let (r, off) = if self.eggs.egg.as_ref().unwrap().disc { (disc_radius(), disc_throw_offset()) } else { (radius(), throw_offset()) };
        let mut reach = off;
        let len = off + r;
        let hits = self.egg_ray(c, (c.0 + d.0 * len, c.1 + d.1 * len), EGG_STOPS);
        for (frac, ..) in hits {
            reach = reach.min((frac * len - r - 0.02).max(0.0));
        }
        (c.0 + d.0 * reach, c.1 + d.1 * reach)
    }

    /// Eggball.caught: an enemy's quick catch of a live throw pops the thrower; a teammate's catch in the zone of a throw
    /// off a wall is a bank shot; otherwise a pass or a catch
    fn egg_caught(&mut self, k: usize) {
        let e = self.eggs.egg.as_ref().unwrap();
        let thrower = if e.in_flight { self.idx(e.st.thrower) } else { None };
        let since = self.tick as i64 - e.st.thrown_at;
        let bounced = e.bounced;
        let (v, h) = { let b = self.sim.body(e.h); ((b.vx, b.vy), e.h) };
        let _ = h;
        let kid = self.players[k].id;
        // (Basketball: a catch is a catch: a steal pops nobody, no bank shots)
        if e.hoop {
            match thrower.filter(|&ti| ti != k) {
                Some(ti) => {
                    let tid = self.players[ti].id;
                    let how = if self.players[ti].team != self.players[k].team { "intercept" } else { "pass" };
                    self.egg_give(k, how, Some(tid));
                }
                None => self.egg_give(k, "catch", None),
            }
            return;
        }
        // (Frisbee: an enemy's catch is a turnover, nobody pops; a teammate's catch in the zone scores)
        if e.disc {
            match thrower {
                Some(ti) if self.players[ti].team != self.players[k].team => {
                    let tid = self.players[ti].id;
                    self.egg_give(k, "intercept", Some(tid));
                }
                Some(ti) => {
                    let tid = self.players[ti].id;
                    self.egg_give(k, "pass", Some(tid));
                    if self.egg_in_goal(k) {
                        let team = self.players[k].team;
                        self.egg_goal(team, 1, vec![k, ti]);
                    }
                }
                None => self.egg_give(k, "catch", None),
            }
            return;
        }
        if let Some(ti) = thrower.filter(|&ti| ti != k && self.players[ti].team != self.players[k].team) {
            // (picked off: within 3 s, the thrower still on the field and the egg still moving, POP_SPEED)
            let live = js_hypot(v.0, v.1) >= throw_speed() * POP_SPEED;
            let quick = since < INTERCEPT_TICKS && self.players[ti].alive && live;
            let tid = self.players[ti].id;
            self.egg_give(k, if quick { "intercept" } else { "catch" }, Some(tid));
            if quick {
                // (the give may have moved nobody: the thrower is still at ti)
                if let Some(ti) = self.idx(tid) {
                    let by = self.idx(kid);
                    self.pop(ti, by, "tag", None);
                }
            }
            return;
        }
        if let Some(ti) = thrower.filter(|&ti| ti != k) {
            // (bank shot: it touched a wall since the throw, a teammate catches it in the zone, under 1.5 s)
            let bank = bounced && since < BANK_TICKS && self.egg_in_goal(k);
            let tid = self.players[ti].id;
            self.egg_give(k, if bank { "bank" } else { "pass" }, Some(tid));
            if bank {
                if self.egg_counting() {
                    self.players[k].ext.stats.banks += 1;
                    self.players[ti].ext.stats.banks += 1;
                }
                let pts = if self.phase == PHASE_OVERTIME { "." } else { ": 2 points." };
                let text = format!("Raptor Boat! {} off the wall to {}{pts}", self.players[ti].name, self.players[k].name);
                self.system(&text, None);
                let team = self.players[k].team;
                self.egg_goal(team, 2, vec![k, ti]);
            }
            return;
        }
        self.egg_give(k, "catch", None);
    }

    /// shared/eggball.ts eggInZone: the ball overlaps a tile of the end zone its team scores in by zoneOverlap
    fn egg_in_goal(&self, i: usize) -> bool {
        let p = &self.players[i];
        if p.h < 0 {
            return false;
        }
        let (x, y) = self.egg_pos(i);
        let want = self.goal_zone_team(p.team);
        let r = self.radius_of(i) - zone_overlap();
        for cy in (y - r).floor() as i64..=(y + r).floor() as i64 {
            for cx in (x - r).floor() as i64..=(x + r).floor() as i64 {
                if cx < 0 || cy < 0 || cx >= self.w as i64 || cy >= self.h as i64 {
                    continue;
                }
                if !self.by_cell[(cy * self.w as i64 + cx) as usize].iter().any(|&fi| self.feats[fi].kind == FeatKind::Endzone && self.feats[fi].team == want) {
                    continue;
                }
                let (nx, ny) = ((cx as f64).max(x.min(cx as f64 + 1.0)), (cy as f64).max(y.min(cy as f64 + 1.0)));
                if (x - nx) * (x - nx) + (y - ny) * (y - ny) < r * r {
                    return true;
                }
            }
        }
        false
    }

    /// Eggball.goal: the cap event, the pause, the points; the side just scored on kicks off
    pub(crate) fn egg_goal(&mut self, team: u8, points: u32, who: Vec<usize>) {
        // (overtime's answer: a plain goal on it ends the game uncounted, eggot.rs)
        if self.egg_ot_refuse(team, points) {
            return;
        }
        let first = self.players[who[0]].id;
        self.events.push(Event::Cap { id: first, team });
        let t = self.tick as i64;
        {
            let e = self.eggs.egg.as_mut().unwrap();
            e.st.phase = Phase::Goal;
            e.st.holder = 0;
            e.st.until = t + GOAL_TICKS;
            e.st.bounce_at = 0;
            e.in_flight = false;
        }
        self.egg_off();
        // (an assist: a carried goal, the scorer's teammate whose pass they caught within ASSIST_TICKS; a bank shot or a
        // Frisbee catch credits the thrower with the goal instead; a steal has no pass)
        let from = self.eggs.egg.as_mut().map_or(None, |e| { e.poss = None; e.pass_from.take() });
        // (Eggball only: a Basketball or Frisbee goal gives no assist, its rows and results as before the Eggball stats)
        if let (true, 1, Some((b, at))) = (self.egg_counting() && self.sandbox.is_none() && self.egg_ball(), who.len(), from) {
            if t - at <= ASSIST_TICKS && b != first {
                if let Some(k) = self.idx(b).filter(|&k| self.players[k].team == team) {
                    self.players[k].ext.stats.assists += 1;
                }
            }
        }
        // (the room's score hook: captures, the record's last cap, addPoint)
        if self.egg_counting() {
            for &k in &who {
                self.players[k].ext.stats.captures += 1;
            }
            self.rec_cap(first);
            // (addPoint: nothing when won by hold time, holdwin.rs; a mini-game keeps its own score)
            if self.mini.is_some() || self.hold_win() == 0 {
                let ti = (team - 1) as usize;
                // (overtime's answer: what the score counts and whether it ends the game, eggot.rs)
                let ot = self.egg_ot_goal(team, points);
                let points = ot.map_or(points, |o| o.0);
                self.st_scored(team, points as i64);
                self.score[ti] += points;
                // (a mini-game decides its own end: no mercy or cap limit, Basketball)
                if self.mini.is_some() {
                    if let Some(e) = self.eggs.egg.as_mut() {
                        e.st.kick = 3 - team;
                    }
                    return;
                }
                self.rec_point(ti);
                let lead = (self.score[0] as i64 - self.score[1] as i64).unsigned_abs() as u32;
                let end = ot.map_or(self.phase == PHASE_OVERTIME || (self.cap_limit > 0 && self.score[ti] >= self.cap_limit) || (self.mercy > 0 && lead >= self.mercy), |o| o.1);
                if end {
                    self.end_game();
                }
            }
        }
        if let Some(e) = self.eggs.egg.as_mut() {
            e.st.kick = 3 - team;
        }
    }

    /// Eggball.pregame: the start countdown: the egg off, everyone on a huddle tile now, a random side to kick off
    fn egg_pregame(&mut self) {
        let kick = if self.random() < 0.5 { 1 } else { 2 };
        let until = self.phase_ends.max(self.tick) as i64 + GOAL_TICKS;
        {
            let e = self.eggs.egg.as_mut().unwrap();
            e.st.phase = Phase::Goal;
            e.st.holder = 0;
            e.st.thrower = 0;
            e.st.bounce_at = 0;
            e.st.kick = kick;
            e.st.until = until;
            e.in_flight = false;
            e.poss = None;
            e.pass_from = None;
            e.first_kick = kick;
        }
        let halves = self.egg_halves();
        self.eggs.egg.as_mut().unwrap().st.half = halves as u8;
        self.egg_off();
        let e = self.eggs.egg.as_mut().unwrap();
        e.lined.clear();
        e.taken.clear();
        let ids: Vec<u8> = self.players.iter().filter(|p| p.team != 0).map(|p| p.id).collect();
        for id in ids {
            if let Some(k) = self.idx(id) {
                self.egg_put(k, false);
            }
        }
    }
    /// Eggball.huddle: everyone quietly popped, back on a huddle tile after the respawn time; the egg to the kicking side
    fn egg_huddle(&mut self) {
        let t = self.tick as i64;
        {
            let e = self.eggs.egg.as_mut().unwrap();
            e.st.phase = Phase::Kickoff;
            e.st.until = t + KICKOFF_TICKS;
            e.st.holder = 0;
            e.st.thrower = 0;
            e.st.bounce_at = 0;
            e.in_flight = false;
        }
        self.egg_off();
        self.eggs.egg.as_mut().unwrap().taken.clear();
        let ids: Vec<u8> = self.players.iter().filter(|p| p.team != 0).map(|p| p.id).collect();
        for id in ids {
            if let Some(k) = self.idx(id) {
                self.egg_put(k, true);
            }
        }
        let kick = self.eggs.egg.as_ref().unwrap().st.kick;
        self.egg_hand_on(kick, None);
    }
    /// Eggball.play: the huddle is over; nobody to give it to: it waits on its spot
    fn egg_play(&mut self) {
        let t = self.tick as i64;
        let e = self.eggs.egg.as_mut().unwrap();
        e.st.phase = Phase::Play;
        if e.disc && e.st.holder != 0 {
            e.st.stall = Some(t + e.stall_ticks);
        }
        if e.st.holder == 0 {
            let spot = e.spot;
            self.egg_place(spot.0, spot.1, 0.0, 0.0);
        }
    }
    /// an Eggball map's egg: not Frisbee's disc or Basketball's ball (the halves and the Eggball stats are its alone)
    fn egg_ball(&self) -> bool {
        self.eggs.egg.as_ref().map_or(false, |e| !e.disc && !e.hoop)
    }
    pub(crate) fn egg_halves(&self) -> bool {
        self.egg_ball() && self.mini.is_none() && self.time_limit_ticks > 0 && self.n_teams() == 2
    }
    /// the second half: each side scores in the end zone the other did (room.rs goal_zone_team), its huddle the other half
    pub(crate) fn egg_sides_switched(&self) -> bool {
        self.eggs.egg.as_ref().map_or(false, |e| e.st.half == 2)
    }
    /// half time: once the clock is half run in play (not overtime), the sides switch. In play, the game stops as after a
    /// goal (3 s nobody steering, then the huddle in the new halves), the side that didn't kick off first kicking off;
    /// in the huddle, the huddle starts again after that stop; in a goal's stop, its huddle is in the new halves. The
    /// page says so (the state's egg.half 2).
    fn egg_half_time(&mut self) {
        let Some(e) = self.eggs.egg.as_ref() else { return };
        if e.st.half == 2 || self.phase != PHASE_PLAYING || !self.egg_halves() {
            return;
        }
        // (a game that started with no countdown: its first half from here, egg_pregame's part)
        if e.st.half == 0 {
            let e = self.eggs.egg.as_mut().unwrap();
            e.st.half = 1;
            if e.first_kick == 0 {
                e.first_kick = e.st.kick;
            }
        }
        if self.tick.saturating_sub(self.next.game_start) < self.time_limit_ticks / 2 {
            return;
        }
        // (the first half's added time runs first, eggadd.rs)
        if self.egg_add_half() {
            return;
        }
        let t = self.tick as i64;
        let e = self.eggs.egg.as_mut().unwrap();
        let phase = e.st.phase;
        e.st.half = 2;
        e.poss = None;
        e.pass_from = None;
        if phase == Phase::Goal {
            return;
        }
        if phase == Phase::Play && (e.first_kick == 1 || e.first_kick == 2) {
            e.st.kick = 3 - e.first_kick;
        }
        e.st.phase = Phase::Goal;
        e.st.holder = 0;
        e.st.thrower = 0;
        e.st.until = t + GOAL_TICKS;
        e.st.bounce_at = 0;
        e.in_flight = false;
        self.egg_off();
    }
    /// Eggball.handOn: the egg to a random player of this side (anyone else if it has nobody); `not`: leaving
    fn egg_hand_on(&mut self, team: u8, not: Option<u8>) {
        let all: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].team != 0 && Some(self.players[k].id) != not).collect();
        let side: Vec<usize> = all.iter().copied().filter(|&k| self.players[k].team == team).collect();
        let pool = if side.is_empty() { all } else { side };
        // (the draw is made even when there's nobody)
        let k = (self.random() * pool.len() as f64).floor() as usize;
        match pool.get(k) {
            Some(&taker) => self.egg_give(taker, "kickoff", None),
            None => self.eggs.egg.as_mut().unwrap().st.holder = 0,
        }
    }
    /// Frisbee's stallOut: held too long, the disc goes to the nearest opponent in play (else it drops, theirs)
    fn egg_stall_out(&mut self, k: usize) {
        let q = if self.players[k].h >= 0 { self.egg_pos(k) } else { self.eggs.egg.as_ref().unwrap().spot };
        let team = self.players[k].team;
        let (mut best, mut bd) = (None, f64::INFINITY);
        for j in 0..self.players.len() {
            let p = &self.players[j];
            if !p.alive || p.h < 0 || p.team == 0 || p.team == team {
                continue;
            }
            let b = self.egg_pos(j);
            let d = (b.0 - q.0) * (b.0 - q.0) + (b.1 - q.1) * (b.1 - q.1);
            if d < bd {
                bd = d;
                best = Some(j);
            }
        }
        if self.egg_counting() {
            self.players[k].ext.stats.drops += 1;
        }
        let id = self.players[k].id;
        match best {
            Some(j) => self.egg_give(j, "stall", Some(id)),
            None => self.egg_drop_side(q.0, q.1, Some(id), 3 - team),
        }
    }
    /// which way a team's own half is: from the egg's spot, away from the end zone it scores in
    fn egg_home_way(&self, team: u8) -> (f64, f64) {
        let want = self.goal_zone_team(team);
        let zs: Vec<&Feat> = self.feats.iter().filter(|f| f.kind == FeatKind::Endzone && f.team == want).collect();
        if !zs.is_empty() {
            let n = zs.len() as f64;
            let (gx, gy) = (zs.iter().fold(0.0, |a, f| a + f.cx) / n, zs.iter().fold(0.0, |a, f| a + f.cy) / n);
            let spot = self.eggs.egg.as_ref().unwrap().spot;
            if let Some(d) = unit(spot.0 - gx, spot.1 - gy) {
                return if d.0.abs() >= d.1.abs() { (js_sign(d.0), 0.0) } else { (0.0, js_sign(d.1)) };
            }
        }
        if team == 1 { (-1.0, 0.0) } else { (1.0, 0.0) }
    }
    /// a random huddle tile: 0 to HUDDLE_BACK tiles back from the egg's spot into their half, up to HUDDLE_SIDE either
    /// side, clear of walls, spikes, pads and the tiles handed out; None on a map too cramped for one
    fn egg_huddle_tile(&mut self, i: usize) -> Option<(f64, f64)> {
        let (ux, uy) = self.egg_home_way(self.players[i].team);
        let spot = self.eggs.egg.as_ref().unwrap().spot;
        let (sx, sy) = (spot.0.floor() + 0.5, spot.1.floor() + 0.5);
        for _ in 0..80 {
            let along = (self.random() * (HUDDLE_BACK + 1) as f64).floor();
            let across = (self.random() * (HUDDLE_SIDE * 2 + 1) as f64).floor() - HUDDLE_SIDE as f64;
            let (x, y) = (sx + ux * along - uy * across, sy + uy * along + ux * across);
            let free = self.eggs.egg.as_ref().unwrap().taken.iter().all(|q| (q.0 - x) * (q.0 - x) + (q.1 - y) * (q.1 - y) > 1.05 * 1.05);
            if self.spawn_clear(i, x, y, false, PHYS_BALL_RADIUS) && free && !self.egg_pad_near(x, y) {
                return Some((x, y));
            }
        }
        None
    }
    /// a boost, bomb, powerup, portal or button within a tile (a ball coming back on it would set it off)
    fn egg_pad_near(&self, x: f64, y: f64) -> bool {
        let (fx, fy) = (x.floor() as i64, y.floor() as i64);
        for cy in fy - 1..=fy + 1 {
            for cx in fx - 1..=fx + 1 {
                // (the flat cell index, as byCell[cy * w + cx]: off the left edge it reads the row above's last cell)
                let idx = cy * self.w as i64 + cx;
                if idx < 0 || idx as usize >= self.by_cell.len() {
                    continue;
                }
                for &fi in &self.by_cell[idx as usize] {
                    let f = &self.feats[fi];
                    if matches!(f.kind, FeatKind::Boost | FeatKind::Bomb | FeatKind::Powerup | FeatKind::Portal | FeatKind::Swappad | FeatKind::Button) && (f.cx - x) * (f.cx - x) + (f.cy - y) * (f.cy - y) < 1.0 {
                        return true;
                    }
                }
            }
        }
        false
    }
    /// Eggball.put: to a huddle tile, at once (the countdown: lineUp) or after a quiet pop and the respawn time (the
    /// huddle)
    fn egg_put(&mut self, i: usize, later: bool) {
        let at = self.egg_huddle_tile(i);
        let (id, team) = (self.players[i].id, self.players[i].team);
        {
            let e = self.eggs.egg.as_mut().unwrap();
            if let Some(a) = at {
                e.taken.push(a);
            }
            if !e.lined.contains(&(id, team)) {
                e.lined.push((id, team));
            }
        }
        if later {
            // (the huddle: a quiet pop, as on leaving: no stats, no shove, powerups end; back here after the respawn
            // time, shown at once)
            if self.players[i].alive {
                self.pop(i, None, "leave", None);
            }
            let Some(i) = self.idx(id) else { return };
            self.players[i].respawn_at = self.tick + self.phys.respawn_ticks;
            // (a huddle tile is two numbers, so the ground's on a multi-layer map, layers.rs; pickSpawn's its own layer)
            let next = match at {
                Some(a) => {
                    self.players[i].pw.fl.spot = 0;
                    Some(a)
                }
                None => self.pick_spawn(i),
            };
            self.players[i].next_spawn = next;
            self.players[i].spawn_shown = false;
            if let Some((x, y)) = next {
                let at = Some(self.players[i].respawn_at);
                self.events.push(Event::SpawnAt { id, x, y, l: self.spot_l(i), at, why: None });
            }
        } else {
            // (lineUp: here now, alive; a huddle tile on the ground, as above)
            if at.is_some() {
                self.players[i].pw.fl.spot = 0;
            }
            self.players[i].respawn_at = 0;
            self.players[i].next_spawn = at;
            self.spawn(i);
        }
    }
}

/// Math.sign for a finite number
fn js_sign(v: f64) -> f64 {
    if v > 0.0 {
        1.0
    } else if v < 0.0 {
        -1.0
    } else {
        v
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unit_vectors() {
        assert_eq!(unit(3.0, 4.0), Some((0.6, 0.8)));
        assert_eq!(unit(0.0, 0.0), None);
        assert_eq!(unit(f64::NAN, 1.0), None);
        assert_eq!(unit(f64::INFINITY, 1.0), None);
    }
    #[test]
    fn state_as_the_page_reads_it() {
        let st = EggState::fresh();
        // (as a value: the keys' order in the text is the object's own, Cargo.toml preserve_order)
        assert_eq!(st.json(), serde_json::from_str::<serde_json::Value>(r#"{"bounceAt":0,"holder":0,"kick":0,"phase":"play","thrower":0,"thrownAt":-1000000000,"until":0}"#).unwrap());
        assert_eq!(st.sig(), " play 0 0 -1000000000");
        // (the numbers as shared/eggball.ts works them out)
        assert_eq!(throw_speed(), 0.5 / (2.0 * std::f64::consts::PI * 0.115 * 0.115) * 2.5);
        assert_eq!(catch_dist(), 0.7625);
    }
    #[test]
    fn scored_on_kicks_off() {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/bpe-egg-f-keyterrain.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = serde_json::json!([{ "name": "R", "team": 1 }, { "name": "B", "team": 2 }]);
        let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
        assert!(room.eggs.egg.is_some() && room.mini.is_none() && room.hold_win() == 0);
        room.phase = PHASE_PLAYING;
        let red = room.players.iter().position(|p| p.team == 1).unwrap();
        let blue = room.players.iter().position(|p| p.team == 2).unwrap();
        for (team, k, score, kick) in [(1, red, [1, 0], 2), (1, red, [2, 0], 2), (2, blue, [2, 1], 1), (2, blue, [2, 2], 1)] {
            room.egg_goal(team, 1, vec![k]);
            assert_eq!((room.score, room.eggs.egg.as_ref().unwrap().st.kick), (score, kick), "team {team} scored");
            assert_eq!(room.phase, PHASE_PLAYING);
        }
    }

    fn four(time_min: u32) -> (Room, [usize; 4]) {
        four_on("bpe-egg-f-keyterrain", time_min)
    }
    fn four_on(file: &str, time_min: u32) -> (Room, [usize; 4]) {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{file}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = serde_json::json!([{ "name": "R1", "team": 1 }, { "name": "R2", "team": 1 }, { "name": "B1", "team": 2 }, { "name": "B2", "team": 2 }]);
        let mut room = Room::from_map(&map, &base, &[1, 1, 2, 2]).expect("map engine");
        room.time_limit_ticks = time_min * 3600;
        room.phase = PHASE_COUNTDOWN;
        room.egg_pregame();
        room.phase = PHASE_PLAYING;
        room.next.game_start = room.tick;
        room.eggs.egg.as_mut().unwrap().st.phase = Phase::Play;
        room.egg_after_step();
        let side = |t: u8| room.players.iter().enumerate().filter(|p| p.1.team == t).map(|p| p.0).collect::<Vec<_>>();
        let (r, b) = (side(1), side(2));
        let k = [r[0], r[1], b[0], b[1]];
        (room, k)
    }
    fn st(room: &Room, k: usize) -> &super::super::stats::Stats {
        &room.players[k].ext.stats
    }
    /// a pass then a goal: one assist for the passer; a pass 10 s or more before the goal, a steal, a bank shot: none
    #[test]
    fn egg_assists() {
        let (mut room, [r1, r2, _b1, _b2]) = four(6);
        let id = |room: &Room, k: usize| room.players[k].id;
        room.egg_give(r1, "kickoff", None);
        let a = id(&room, r1);
        room.egg_give(r2, "pass", Some(a));
        room.tick += 599;
        room.egg_goal(1, 1, vec![r2]);
        assert_eq!((st(&room, r1).assists, st(&room, r2).assists, st(&room, r2).captures), (1, 0, 1));
        // (too old: 601 ticks)
        room.eggs.egg.as_mut().unwrap().st.phase = Phase::Play;
        room.egg_give(r1, "catch", None);
        room.egg_give(r2, "pass", Some(a));
        room.tick += 601;
        room.egg_goal(1, 1, vec![r2]);
        assert_eq!(st(&room, r1).assists, 1);
        // (a pass, then the catcher's own throw to themselves picked up: still their pass? no, a catch of nobody's)
        room.eggs.egg.as_mut().unwrap().st.phase = Phase::Play;
        room.egg_give(r1, "catch", None);
        room.egg_give(r2, "pass", Some(a));
        room.egg_give(r2, "catch", None);
        room.egg_goal(1, 1, vec![r2]);
        assert_eq!(st(&room, r1).assists, 1);
        assert_eq!(room.stats_json()[0].as_array().unwrap().len(), 21, "Eggball rows carry 3 more");
    }
    /// Basketball and Frisbee count none of the Eggball stats (the 7 Basketball games of the recorded set kept as they
    /// were: a pass then a basket gave the passer an assist, a cell of the stats row): no assist, takeaway, turnover or
    /// side's hold, no halves, rows of 18 cells and no Eggball keys in the result
    #[test]
    fn egg_stats_not_basketball_or_frisbee() {
        for file in ["bpe-hoops-f-keygoal", "bpe-disc-f-keyterrain"] {
            let (mut room, [r1, r2, b1, _b2]) = four_on(file, 6);
            let id = |room: &Room, k: usize| room.players[k].id;
            room.egg_give(r1, "kickoff", None);
            let a = id(&room, r1);
            room.egg_give(r2, "pass", Some(a));
            room.egg_after_step();
            room.tick += 60;
            room.egg_goal(1, 1, vec![r2]);
            room.eggs.egg.as_mut().unwrap().st.phase = Phase::Play;
            room.egg_give(r2, "catch", None);
            room.egg_give(b1, "tackle", Some(id(&room, r2)));
            for k in [r1, r2, b1] {
                let s = st(&room, k);
                assert_eq!((s.assists, s.takeaways, s.turnovers, s.team_hold_ticks, s.egg), (0, 0, 0, 0, false), "{file}");
            }
            assert_eq!(room.stats_json()[0].as_array().unwrap().len(), 18, "{file}");
            assert!(room.egg_state().unwrap().get("half").is_none(), "{file}");
            assert!(!room.egg_halves() && !room.egg_sides_switched(), "{file}");
        }
    }
    #[test]
    fn egg_turnover_pops() {
        let (mut room, [r1, r2, b1, b2]) = four(6);
        assert_eq!(room.phys.respawn_ticks, 180);
        let id = |room: &Room, k: usize| room.players[k].id;
        // (a pass from `from` in the air `since` ticks at `share` of the throw speed, caught by `k` where they stand)
        let pass = |room: &mut Room, from: usize, k: usize, since: i64, share: f64| {
            let t = room.tick as i64;
            let tid = room.players[from].id;
            {
                let e = room.eggs.egg.as_mut().unwrap();
                e.st.holder = 0;
                e.st.thrower = tid;
                e.st.thrown_at = t - since;
                e.in_flight = true;
                e.bounced = false;
            }
            let (x, y) = room.egg_pos(k);
            room.egg_place(x, y, throw_speed() * share, 0.0);
            room.events.clear();
            room.egg_caught(k);
        };
        let popped = |room: &Room| room.events.iter().filter_map(|e| if let Event::Pop { id, by, cause } = e { Some((*id, *by, *cause)) } else { None }).collect::<Vec<_>>();
        // 1. tackle: r1 holds, b1 touches: r1 pops for 3 s, b1 has it
        room.egg_give(r1, "kickoff", None);
        room.events.clear();
        room.egg_touch(r1, b1);
        assert!(!room.players[r1].alive && room.players[r1].respawn_at == room.tick + 180, "tackled holder out 3 s");
        assert_eq!(room.eggs.egg.as_ref().unwrap().st.holder, id(&room, b1));
        assert_eq!(popped(&room), vec![(id(&room, r1), Some(id(&room, b1)), "tag")]);
        // 2. b1 throws, r2 picks it off 1.6 s later at 30% of the throw speed (at 0.45 this popped nobody): b1 pops
        pass(&mut room, b1, r2, 96, 0.3);
        assert_eq!(room.eggs.egg.as_ref().unwrap().st.holder, id(&room, r2));
        assert!(room.events.iter().any(|e| matches!(e, Event::Egg { how: "intercept", .. })));
        assert_eq!(popped(&room), vec![(id(&room, b1), Some(id(&room, r2)), "tag")]);
        assert!(!room.players[b1].alive && room.players[b1].respawn_at == room.tick + 180 && room.players[r2].alive);
        // 3. at 16% (just over the line) at 2.9 s: still a pop
        room.players[b1].alive = true;
        pass(&mut room, b1, r2, 174, 0.16);
        assert_eq!(popped(&room).len(), 1, "a pass still moving under 3 s pops");
        // 4. a dribble (10% of the throw speed): a plain catch, nobody pops
        room.players[b1].alive = true;
        pass(&mut room, b1, r2, 60, 0.1);
        assert!(popped(&room).is_empty() && room.events.iter().any(|e| matches!(e, Event::Egg { how: "catch", .. })), "a rolling egg is a catch");
        // 5. 3 s after the throw at full speed: a catch
        pass(&mut room, b1, r2, 180, 1.0);
        assert!(popped(&room).is_empty(), "3 s old: a catch");
        // 6. a teammate's catch: a pass, nobody pops
        pass(&mut room, b1, b2, 30, 1.0);
        assert!(popped(&room).is_empty() && room.events.iter().any(|e| matches!(e, Event::Egg { how: "pass", .. })));
        // 7. the thrower already popped: the catch pops nobody
        room.players[b1].alive = false;
        room.players[r1].alive = true;
        pass(&mut room, b1, r1, 30, 1.0);
        assert!(popped(&room).is_empty());
    }
    /// a tackle: a takeaway for the tackler, a turnover for the holder; an intercepted pass the same; a loose egg picked up
    /// by the other side: a turnover, no takeaway; a teammate's pick-up and the kickoff: nothing
    #[test]
    fn egg_takeaways_and_turnovers() {
        let (mut room, [r1, r2, b1, b2]) = four(6);
        let id = |room: &Room, k: usize| room.players[k].id;
        room.egg_give(r1, "kickoff", None);
        room.egg_give(b1, "tackle", Some(id(&room, r1)));
        assert_eq!((st(&room, b1).takeaways, st(&room, r1).turnovers), (1, 1));
        // (b1 throws, r2 picks it off)
        room.egg_give(r2, "intercept", Some(id(&room, b1)));
        assert_eq!((st(&room, r2).takeaways, st(&room, b1).turnovers), (1, 1));
        // (r2 popped by a spike, the egg loose, b2 picks it up)
        room.egg_drop(1.0, 1.0, Some(id(&room, r2)));
        room.egg_give(b2, "catch", None);
        assert_eq!((st(&room, b2).takeaways, st(&room, r2).turnovers), (0, 1));
        // (b2 drops it, b1 picks it up: same side; a goal, then the kickoff to red: nobody's)
        room.egg_drop(1.0, 1.0, Some(id(&room, b2)));
        room.egg_give(b1, "catch", None);
        room.egg_goal(2, 1, vec![b1]);
        room.egg_give(r1, "kickoff", None);
        let all: Vec<(u32, u32)> = [r1, r2, b1, b2].iter().map(|&k| (st(&room, k).takeaways, st(&room, k).turnovers)).collect();
        assert_eq!(all, vec![(0, 1), (1, 1), (1, 1), (0, 0)]);
        let end = Room::stats_plain(st(&room, b1));
        assert!(end["takeaways"] == 1 && end["turnovers"] == 1 && end["assists"] == 0 && end.get("teamHoldTicks").is_some(), "{end}");
    }
    /// possession: each side's players' hold ticks sum to the side's, usage sums to 100% for a side that stayed whole; a
    /// player who joins late counts their side's holding only from then
    #[test]
    fn egg_possession_and_usage() {
        let (mut room, [r1, r2, b1, b2]) = four(6);
        room.players[b2].team = 0;
        let hold = |room: &mut Room, k: usize, n: u32| {
            room.egg_give(k, "catch", None);
            for _ in 0..n {
                room.egg_after_step();
                room.tick += 1;
            }
        };
        hold(&mut room, r1, 50);
        hold(&mut room, b1, 30);
        room.players[b2].team = 2;
        hold(&mut room, r2, 20);
        hold(&mut room, b2, 15);
        hold(&mut room, b1, 5);
        let s = |room: &Room, k: usize| (st(room, k).hold_ticks, st(room, k).team_hold_ticks);
        assert_eq!([s(&room, r1), s(&room, r2), s(&room, b1), s(&room, b2)], [(50, 70), (20, 70), (35, 50), (15, 20)]);
        // (usage in hundredths of a percent, integers: red 7142 + 2857 rounds to a whole 100%)
        assert_eq!(50 + 20, s(&room, r1).1);
        assert!(st(&room, b2).egg && st(&room, r1).egg);
    }
    /// holding the egg counts hold_ticks and team_hold_ticks every tick and the players list shows neither: no mark
    /// (msgs.rs ExtCell quiet), so the kept list holds (statemsg.rs PlCache) while someone holds it
    #[test]
    fn egg_hold_counts_set_no_list_mark() {
        let (mut room, [r1, ..]) = four(6);
        room.egg_give(r1, "catch", None);
        room.egg_after_step();
        room.tick += 1;
        for p in room.players.iter_mut() {
            p.ext.changed = false;
        }
        let before = (st(&room, r1).hold_ticks, st(&room, r1).team_hold_ticks);
        for _ in 0..30 {
            room.egg_after_step();
            room.tick += 1;
        }
        assert_eq!((st(&room, r1).hold_ticks, st(&room, r1).team_hold_ticks), (before.0 + 30, before.1 + 30));
        let marked: Vec<u8> = room.players.iter().filter(|p| p.ext.changed).map(|p| p.id).collect();
        assert!(marked.is_empty(), "marked while the egg was held: {marked:?}");
    }
    /// half time: in play at half the clock, the game stops as after a goal, the sides switch (the zone each side scores in,
    /// its huddle half), the side that didn't kick off first kicks off, the state says half 2; once only; none without a
    /// clock
    #[test]
    fn egg_half_time_switches_sides() {
        let (mut room, [r1, ..]) = four(1);
        let first = room.eggs.egg.as_ref().unwrap().first_kick;
        assert_eq!(room.egg_state().unwrap()["half"], 1);
        let g = room.goal_zone_team(1);
        assert_eq!(room.home_zone_team(1), 3 - g);
        room.egg_give(r1, "kickoff", None);
        room.tick = room.next.game_start + 1799;
        room.egg_after_step();
        assert_eq!(room.egg_state().unwrap()["half"], 1);
        room.tick += 1;
        room.egg_after_step();
        let e = room.eggs.egg.as_ref().unwrap();
        assert_eq!((e.st.half, e.st.phase, e.st.holder, e.st.kick, e.st.until), (2, Phase::Goal, 0, 3 - first, room.tick as i64 + GOAL_TICKS));
        assert_eq!(room.egg_state().unwrap()["half"], 2);
        assert_eq!((room.goal_zone_team(1), room.home_zone_team(1), room.goal_zone_team(2)), (3 - g, g, g));
        assert!(room.egg_frozen());
        // (then the huddle in the new halves, and no second switch)
        room.tick += GOAL_TICKS as u32;
        room.egg_after_step();
        assert_eq!(room.eggs.egg.as_ref().unwrap().st.phase, Phase::Kickoff);
        room.tick += 4000;
        room.egg_after_step();
        assert_eq!(room.eggs.egg.as_ref().unwrap().st.half, 2);
        // (a new game: the first half again; a game with no clock has no halves)
        room.phase = PHASE_COUNTDOWN;
        room.egg_pregame();
        assert_eq!((room.eggs.egg.as_ref().unwrap().st.half, room.goal_zone_team(1)), (1, g));
        room.time_limit_ticks = 0;
        room.egg_pregame();
        assert!(room.egg_state().unwrap().get("half").is_none());
    }
}

#[cfg(test)]
#[path = "egg_self_pass_test.rs"]
mod self_pass_test;
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/egg.rs"] pub(crate) mod test_set;
