//! What team.rs and powers.rs use from the other brain_rs files, in one place: W1's view, world, bot, jsnum and consts
//! and W2/W3's map, shots and seen helpers, in the shapes team.rs and powers.rs call them.
pub use super::bot::{Assignment, Ctx, Job, Target};
pub use super::consts::{pu_index as pu_index_opt, PHYS, POWER};
pub use super::jsnum::{atan2, exp, hypot, max, min, round, sign};

pub use super::view::{is_diag_char, is_solid_char, FeatType, Feature, Gate, ParsedMap};
pub use super::map::{BotData, Field, Grid};
pub use super::shots::{PadShots, SHOT_N};
pub use super::world::{Ball, Phase, Room};

/* constants in the types these files use (values from consts.rs, which keeps them as i64) */
pub const TEAM_RED: u8 = super::consts::TEAM_RED as u8;
pub const TEAM_BLUE: u8 = super::consts::TEAM_BLUE as u8;
pub const KEY_UP: u32 = super::consts::KEY_UP as u32;
pub const KEY_DOWN: u32 = super::consts::KEY_DOWN as u32;
pub const KEY_LEFT: u32 = super::consts::KEY_LEFT as u32;
pub const KEY_RIGHT: u32 = super::consts::KEY_RIGHT as u32;
pub const KEY_ACTION: u32 = super::consts::KEY_ACTION as u32;
/* physics.ts ACT_* (not in consts.rs) */
pub const ACT_BOMB: u32 = 1;
pub const ACT_DASH: u32 = 2;
pub const ACT_BRAKE: u32 = 3;
pub const ACT_MINE: u32 = 4;
pub const ACT_BLINK: u32 = 5;
pub const ACT_SWAP: u32 = 6;
pub const ACT_OIL: u32 = 7;
pub const ACT_GRAPPLE: u32 = 8;
pub const ACT_SHOCK: u32 = 9;
pub const ACT_SITTER: u32 = 10;
pub const ACT_JET: u32 = 11;
pub const ACT_SLOW: u32 = 12;
pub const ACT_HEAVY: u32 = 13;
/* constants.ts TEAM_MECH.sling (not in consts.rs) */
pub const SLING_TOUCH: f64 = 0.12;
pub const SLING_WINDUP: f64 = 15.0;
pub const SLING_SPEED: f64 = 15.0;

pub fn pu_index(name: &str) -> usize {
    pu_index_opt(name).unwrap_or_else(|| panic!("no powerup {name}"))
}
/// the map's mode (MapDef.mode; capture the flag when unset)
pub fn mode(m: &ParsedMap) -> &str {
    m.def.get("mode").and_then(|v| v.as_str()).unwrap_or("ctf")
}
/// room.slingOn (world.rs keeps it)
pub fn sling_on(room: &Room) -> bool {
    room.sling_on
}
/// room.isPrivate && guardOn(room.settings.rules) (world.rs keeps it)
pub fn guard_on(room: &Room) -> bool {
    room.guard_on
}
/// spaceAct's actionOf(powerFlags(p.pu, p.puAt, tick, 0, 0)) (world.rs Room::power_act)
pub fn power_act(room: &Room, p: usize) -> u32 {
    room.power_act(&room.players[p])
}

/* ---------- W2's map.rs and shots.rs and W3's seen.rs, as botTeam/botPowers call them ---------- */
/* (harness B, w4_harness.rs: every ask is noted, to be checked against the TypeScript's in order) */
#[cfg(test)]
thread_local! {
    pub static ASKS: std::cell::RefCell<Vec<serde_json::Value>> = const { std::cell::RefCell::new(Vec::new()) };
}
#[cfg(test)]
pub fn jf(x: f64) -> serde_json::Value {
    if x.is_finite() && !(x == 0.0 && x.is_sign_negative()) {
        serde_json::json!(x)
    } else {
        serde_json::json!(if x.is_nan() { "NaN" } else if x == f64::INFINITY { "Inf" } else if x == f64::NEG_INFINITY { "-Inf" } else { "-0" })
    }
}
macro_rules! ask {
    ($($e:expr),*) => {
        #[cfg(test)]
        ASKS.with(|a| a.borrow_mut().push(serde_json::json!([$($e),*])));
    };
}
/// botSeen.ts placeVel (seen.rs)
pub fn place_vel(cx: &mut Ctx, p: usize) -> (f64, f64) {
    ask!("pv", cx.room.players[p].id);
    super::seen::place_vel(cx, p)
}
/// botMap.ts gridFor
pub fn grid_for(d: &mut BotData, m: &ParsedMap) -> std::rc::Rc<Grid> {
    d.grid(m)
}
/// botMap.ts stackCell (one floor: y * w + x)
pub fn stack_cell(g: &Grid, l: i32, x: i32, y: i32) -> i32 {
    super::map::stack_cell(g, l as i64, x as i64, y as i64) as i32
}
/// botMap.ts fieldTo
pub fn field_to(d: &mut BotData, m: &ParsedMap, x: f64, y: f64, l: Option<i32>) -> Option<Field> {
    ask!("ft", jf(x), jf(y), l);
    d.field_to(m, x, y, l.map(|v| v as u8))
}
/// botMap.ts fieldToZone
pub fn field_to_zone(d: &mut BotData, m: &ParsedMap, team: u8) -> Option<Field> {
    ask!("fz", team);
    d.field_to_zone(m, team)
}
/// botMap.ts fieldAt
pub fn field_at(m: &ParsedMap, f: Option<&Field>, x: f64, y: f64, tx: f64, ty: f64, l: i32) -> f64 {
    super::map::field_at(m, f.map(|f| &f[..]), x, y, tx, ty, l as i64)
}
/// botMap.ts routeDown
pub fn route_down(m: &ParsedMap, f: &Field, x: f64, y: f64, n: i32) -> Vec<i32> {
    super::map::route_down(m, &f[..], x, y, n as i64).into_iter().map(|k| k as i32).collect()
}
/// botMap.ts routeCost on the plain grid
pub fn route_cost(d: &mut BotData, m: &ParsedMap, from: i32, to: i32, blocked: &[u8]) -> f64 {
    ask!("rc", from, to, blocked.iter().enumerate().filter(|(_, v)| **v != 0).map(|(k, _)| k).collect::<Vec<_>>());
    d.route_cost(m, false, from as i64, to as i64, blocked)
}
/// botShots.ts padShotsFor
pub fn pad_shots_for(d: &mut BotData, m: &ParsedMap, p: &super::consts::Phys, team: u8, all: bool) -> Option<std::rc::Rc<Vec<PadShots>>> {
    ask!("ps", team, all);
    d.pad_shots_for(m, p, team, all)
}
/// gridFor(m).cost[k] === Infinity
pub fn grid_wall(g: &Grid, k: usize) -> bool {
    g.cost[k] == f32::INFINITY
}
