#![allow(dead_code)]
pub mod bot;
pub mod unstick;
pub mod fields;
pub mod bot_decide;
pub mod bot_fns;
pub mod bot_plays_w1;
pub mod bot_think;
pub mod closed;
pub mod s2;
pub mod consts;
pub mod diff;
pub mod jsnum;
pub mod map;
pub mod rng;
pub mod view;
pub mod world;
/// W1's stand-ins for decide's callees not on main yet (deleted as they land)
pub mod w1_pending;

/// a live room's brain random: its own stream, seeded from the clock and the process (the TypeScript brain's V8
/// stream is unseeded too; only the recorder's is fixed, rng::REC_SEED)
pub fn seed() -> u32 {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos() as u64);
    (t ^ (t >> 32) ^ ((std::process::id() as u64) << 16)) as u32
}

// ---- W2 (map, juke, lineup, shots, route) ----
pub mod bot_route;
pub mod bot_shots;
pub mod juke;
pub mod lineup;
pub mod map_check;
pub mod route_check;
pub mod shots;

// ---- W3 (drive, hazards, escape, read, time, cap, race, seen, moves, flags, orbwait, boost, hop, intercept, targets) ----
pub mod boost;
pub mod arrive;
pub mod cap;
pub mod drive;
pub mod escape;
pub mod flags;
pub mod defense;
pub mod sack;
pub mod bombs;
pub mod bomb_skill;
pub mod hop;
pub mod intercept;
pub mod moves;
pub mod orbwait;
pub mod race;
pub mod read;
pub mod seen;
pub mod time;
pub mod w3shared;
pub mod w3_pending;
pub mod bot_targets;
mod w3check;

// ---- W4 (team, powers, plays) ----
pub mod bot_plays;
pub mod plays_check;
// (TS-OFF stage 7: the gate over every map, rule set and level, with each refusal's reason)
pub mod why;
// (TS-OFF stage 7: a refused game played worse by this brain, never handed to the network brain)
pub mod degrade;
pub mod powers;
pub mod team;
pub mod w4deps;
#[cfg(test)]
mod w4_harness;

// ---- W5 (snipes and the bomb trap; then grabSafety, grabEscape) ----
pub mod bot_snipe;
pub mod snipe_check;
// (scope 2: modes beyond ctf/nf)
pub mod egg_check;
pub mod s2_egg;

// ---- S2-C (scope 2: Infection, Race, Reach the goal, Hangout, Light trails, Rally and the kick, Frisbee) ----
pub mod s2_modes;
pub mod s2_rally;
pub mod s2_trails;
pub mod s2_disc;
pub mod s2c_check;
// ---- S2-B (Knockout's bots; then abilities, items, crates) ----
pub mod knock_check;
pub mod s2_knock;
pub mod s2_items;
pub mod s2b;
pub mod s2_abil;

// ---- S2-A (scope 2: Boostball; then the hooks wired, host rules) ----
pub mod bb_check;
pub mod s2_boostball;
pub mod s2_rules;

// ---- M2 (mini-games, groups E, F, G, I: Dodgeball, Tilt maze, Arrows, Death arrows, Wisp) ----
pub mod m2_check;
pub mod m2_pending;
pub mod s2_m2;
pub mod s2_mini_e;
pub mod s2_mini_f;
pub mod s2_mini_g;
pub mod s2_mini_i;

// M1 (mini-games: shared plumbing and groups A to D)
pub mod s2_mini;
pub mod s2_mini_a;
pub mod s2_mini_b;
pub mod s2_mini_c;
pub mod s2_mini_d;
pub mod s2_mini_core;
// ---- M3 (scope 2 mini-games: Knockout as a mini, Heavyweights, Skate rink; then Dungeon and Boss fight) ----
pub mod m3_check;
pub mod s2_m3;
pub mod s2_mini_dg;
pub mod s2_mini_k;
pub mod s2_mini_l;
pub mod s2_mini_m;
pub mod s2_mini_props;
// ---- G1 (scope 2: gravity maps; then multi-layer maps, hazards, free objects) ----
pub mod s2_grav;
/// the hazards pack for bots (botHazards.ts: saws, movers, crumbling floors; B4)
pub mod hazards;
