//! The room: one game of capture the flag on a plain top-down map, ported from src/server/room.ts (Room.stepTick's
//! order for what such a map uses: inputs, the physics step, ball touches, flags, then the snapshot). PROTOTYPE:
//! no bots, powerups, modes, overtime, chat, votes or stats; a pop (a tag on a carrier) is ported only as far as noted
//! in README.md.
use crate::sim::{self, Kind, Sim, Touch};
use serde_json::Value;
#[path = "nextgame.rs"]
pub mod nextgame;
#[path = "adminset.rs"]
pub mod adminset;
#[path = "custom.rs"]
pub mod custom;
/// the base a room opens from, made here
#[path = "base.rs"]
pub mod base;
#[path = "rules.rs"]
pub mod rules;
/// the physics sets, Classic and TagBalls (constants.ts PHYS_CLASSIC, rules.ts physFor)
#[path = "physset.rs"]
pub mod physset;
/// ball shapes, the custom rule (shared/shapes.ts)
#[path = "shapes.rs"]
pub mod shapes;
#[path = "lists.rs"]
pub mod lists;
/// custom games of the modes played people only: never without the bots asked for
#[path = "peopleonly.rs"]
pub mod peopleonly;
/// map scripts: the language, and the room's side
#[path = "script.rs"]
pub mod script;
#[path = "scriptroom.rs"]
pub mod scriptroom;
#[path = "scrims.rs"]
pub mod scrims;
/// win by hold time
#[path = "holdwin.rs"]
pub mod holdwin;
/// clutch time
#[path = "clutch.rs"]
pub mod clutch;
/// 3 and 4 teams
#[path = "fourteams.rs"]
pub mod fourteams;
/// published maps and maps under test in a public room's rotation
#[path = "rotations.rs"]
pub mod rotations;
#[path = "msgs.rs"]
pub mod msgs;
#[path = "chat.rs"]
pub mod chat;
#[path = "statemsg.rs"]
pub mod statemsg;
#[path = "stats.rs"]
pub mod stats;
#[path = "emotes.rs"]
pub mod emotes;
#[path = "seathold.rs"]
pub mod seathold;
#[path = "joinplace.rs"]
pub mod joinplace;
#[path = "leaveto.rs"]
pub mod leaveto;
#[path = "joincount.rs"]
pub mod joincount;
#[path = "spectators.rs"]
pub mod spectators;
#[path = "idle.rs"]
pub mod idle;
#[path = "watching.rs"]
pub mod watching;
#[path = "golden.rs"]
pub mod golden;
#[path = "updatehold.rs"]
pub mod updatehold;
#[path = "records.rs"]
pub mod records;
#[path = "ranked.rs"]
pub mod ranked;
#[path = "rankedmatch.rs"]
pub mod rankedmatch;
#[path = "kudos.rs"]
pub mod kudos;
#[path = "votekick.rs"]
pub mod votekick;
#[path = "funitems.rs"]
pub mod funitems;
#[path = "staff.rs"]
pub mod staff;
#[path = "botchat.rs"]
pub mod botchat;
#[path = "names.rs"]
pub mod names;
#[path = "voice.rs"]
pub mod voice;
#[path = "egg.rs"]
pub mod egg;
#[path = "eggbrain.rs"]
pub mod eggbrain;
#[path = "eggline.rs"]
pub mod eggline;
#[path = "eggot.rs"]
pub mod eggot;
#[path = "eggadd.rs"]
pub mod eggadd;
#[path = "funvote.rs"]
pub mod funvote;
#[path = "botcaps.rs"]
pub mod botcaps;
#[path = "rally.rs"]
pub mod rally;
#[path = "gravity.rs"]
pub mod gravity;
/// Box movement on gravity maps: the box's body, its moves' numbers, the snapshot's shape block
#[path = "boxy.rs"]
pub mod boxy;
#[path = "gravfeel.rs"]
pub mod gravfeel;
/// Thrusters' feel on gravity maps (THRUST-FEEL)
#[path = "thrustfeel.rs"]
pub mod thrustfeel;
#[path = "walljump.rs"]
pub mod walljump;
/// (brittle platforms' tests, grav-brittle: the rule is traps.rs's)
#[cfg(test)]
#[path = "brittle.rs"]
mod brittle;
/// (Stomp's scenario tests: the rule is stomp.rs's)
#[cfg(test)]
#[path = "stomp_test.rs"]
mod stomp_test;
/// (grapple-jump's scenario tests: the rule is abilities.rs's)
#[cfg(test)]
#[path = "grapple_jump_test.rs"]
mod grapple_jump_test;
/// (portal-shove-4 and bomb-reach-5's scenario tests: the reach of a portal exit's shove and of a Rolling Bomb)
#[cfg(test)]
#[path = "reach_test.rs"]
mod reach_test;
/// (portal-sit's scenario tests: the rule is portalsit.rs's)
#[cfg(test)]
#[path = "portal_sit_test.rs"]
mod portal_sit_test;
/// (portal-sit-2's back-side window: its scenario tests, portalsit.rs)
#[cfg(test)]
#[path = "portal_sit_window_test.rs"]
mod portal_sit_window_test;
/// (standing on another ball: ball-stand's scenario tests)
#[cfg(test)]
#[path = "ball_stand_test.rs"]
pub(crate) mod ball_stand_test;
#[cfg(all(test, feature = "space", floor_only))]
#[path = "spin_default_test.rs"]
mod spin_default_test;
/// (the Jump 3D rule in a room: engine/, handover-01)
#[cfg(all(test, feature = "space", floor_only))]
#[path = "jump3d_room_test.rs"]
mod jump3d_room_test;
#[cfg(all(test, feature = "space", floor_only))]
#[path = "predict_j3_test.rs"]
mod predict_j3_test;
/// (the Jump 3D rule's ways out of the air and its flips: handover-01 round 2)
#[cfg(all(test, feature = "space", floor_only))]
#[path = "jump3d_exits_test.rs"]
mod jump3d_exits_test;
#[cfg(all(test, feature = "space", floor_only))]
#[path = "jump3d_fix3_test.rs"]
mod jump3d_fix3_test;
/// (the real-mode tests: a mode acting on a ball in the air, each with its rule-off control)
#[cfg(all(test, feature = "space", floor_only))]
#[path = "jump3d_modes_test.rs"]
mod jump3d_modes_test;
#[cfg(all(test, feature = "space", floor_only))]
#[path = "onespace_world_test.rs"]
mod onespace_world_test;
/// (rroom-knock: the page's own-ball knocks in a Rapier 3D room against today's, per kind)
#[cfg(all(test, feature = "space", floor_only))]
#[path = "knock3d_test.rs"]
mod knock3d_test;
#[cfg(all(test, feature = "space", floor_only))]
#[path = "rotation_walls_test.rs"]
mod rotation_walls_test;
#[cfg(all(test, feature = "space", floor_only))]
#[path = "all3d_trial_test.rs"]
mod all3d_trial_test;
#[cfg(all(test, feature = "space", floor_only))]
#[path = "jump3d_matrix_test.rs"]
mod jump3d_matrix_test;
/// (the page's correction as the page makes it, one helper for every Jump 3D test that drives the predictor)
#[cfg(all(test, feature = "space", floor_only))]
#[path = "j3_page_test.rs"]
pub(crate) mod j3_page_test;
/// (j3aj on the room's real bodies: old readers, the fixtures scripts/j3aj-bodies-test.ts reads)
#[cfg(all(test, feature = "space", floor_only))]
#[path = "j3aj_bodies_test.rs"]
mod j3aj_bodies_test;
#[cfg(all(test, feature = "space", floor_only))]
#[path = "jump3d_review2_page_test.rs"]
mod jump3d_review2_page_test;
/// (the 13i verifier's probes)
#[cfg(test)]
#[path = "verify13i.rs"]
mod verify13i;
/// water and sand on gravity maps: swimming and sinking
#[path = "gwet.rs"]
pub mod gwet;
/// cannons ('V'), on gravity and top-down maps
#[path = "cannon.rs"]
pub mod cannon;
/// the ball pit
#[path = "pit.rs"]
pub mod pit;
#[path = "gpieces.rs"]
pub mod gpieces;
#[path = "runs.rs"]
pub mod runs;
#[path = "clears.rs"]
pub mod clears;
#[path = "grouplive.rs"]
pub mod grouplive;
#[path = "playtest.rs"]
pub mod playtest;
#[path = "cps.rs"]
pub mod cps;
#[path = "infect.rs"]
pub mod infect;
#[path = "hang.rs"]
pub mod hang;
#[path = "door.rs"]
pub mod door;
#[path = "hangrooms.rs"]
pub mod hangrooms;
/// sandboxes: free play with tools, the panel's bots, slow motion (server/sandboxRoom.ts)
#[path = "sandbox.rs"]
pub mod sandbox;
/// a local game's scenario (the browser's room only: the editor's Play here, room-wasm)
#[path = "scenario.rs"]
pub mod scenario;
/// the page's predictor on the room (room-wasm pred_*, never on a server)
#[path = "predict.rs"]
pub mod predict;
/// (W9) the predictor's world state beyond the players' balls
#[path = "predict_state.rs"]
pub mod predict_state;
/// the game kinds it plays past public flag games (custom games, the modes)
#[path = "predict_modes.rs"]
pub mod predict_modes;
/// Eggball and Frisbee on it (room-wasm-9e)
#[path = "predict_egg.rs"]
pub mod predict_egg;
/// the side predictors' parts it plays: Boost's meters (room-wasm-9e)
#[path = "predict_side.rs"]
pub mod predict_side;
/// the page's side objects on it: the egg, Volleyball's ball, Boostball's big ball's height (pred-rs)
#[path = "predict_obj.rs"]
pub mod predict_obj;
/// props on it: contraptions and the ball pit (tsoff-6b)
#[path = "predict_props.rs"]
pub mod predict_props;
/// a mode's own balls on it: Dungeon's and Boss fight's foes (tsoff-6d)
#[path = "predict_foes.rs"]
pub mod predict_foes;
/// a ball at rest put to sleep in a predictor opened mid-map (pred-b13)
#[path = "predict_sleep.rs"]
pub mod predict_sleep;
#[path = "predict_soft.rs"]
pub mod predict_soft;
/// what each step leaves for the next in the page's predictor, put back before a replay
#[path = "predict_back.rs"]
pub mod predict_back;
#[cfg(all(feature = "space", floor_only))]
#[path = "predict_j3.rs"]
pub mod predict_j3;
#[path = "trails.rs"]
pub mod trails;
#[path = "mini.rs"]
pub mod mini;
#[path = "mini2.rs"]
pub mod mini2;
#[path = "jump.rs"]
pub mod jump;
#[path = "mini3.rs"]
pub mod mini3;
#[path = "hockey.rs"]
pub mod hockey;
#[path = "dodge.rs"]
pub mod dodge;
#[path = "wisp.rs"]
pub mod wisp;
#[path = "koth.rs"]
pub mod koth;
/// Builder run (builder.rs) and its pieces (buildpieces.rs)
#[path = "builder.rs"]
pub mod builder;
#[path = "buildpieces.rs"]
pub mod buildpieces;
/// `tb-rooms bench-pile` (benchpile.rs): native only
#[cfg(not(target_arch = "wasm32"))]
#[path = "benchpile.rs"]
pub mod benchpile;
#[path = "mini4.rs"]
pub mod mini4;
#[path = "volley.rs"]
pub mod volley;
#[path = "hw.rs"]
pub mod hw;
#[path = "mini5.rs"]
pub mod mini5;
#[path = "mini6.rs"]
pub mod mini6;
#[path = "mini7.rs"]
pub mod mini7;
#[path = "mini8.rs"]
pub mod mini8;
#[path = "mini9.rs"]
pub mod mini9;
#[path = "boostball.rs"]
pub mod boostball;
/// Dungeon and Boss fight (mini-games with foes)
#[path = "dungeon.rs"]
pub mod dungeon;
/// moving platforms on a gravity map
#[path = "gravmovers.rs"]
pub mod gravmovers;
#[path = "shell.rs"]
pub mod shell;
#[path = "terrain.rs"]
pub mod terrain;
#[path = "traps.rs"]
pub mod traps;
#[path = "tracks.rs"]
pub mod tracks;
#[path = "knock.rs"]
pub mod knock;
#[path = "spikes.rs"]
pub mod spikes;
#[path = "floods.rs"]
pub mod floods;
#[path = "viewfilter.rs"]
pub mod viewfilter;
/// teammates' aim in Eggball (team-aim), beside the state, never in the simulation
#[path = "teamaim.rs"]
pub mod teamaim;
#[path = "snaprate.rs"]
pub mod snaprate;
#[path = "carry.rs"]
pub mod carry;
#[path = "groups.rs"]
pub mod groups;
#[path = "duel.rs"]
pub mod duel;
/// ramps and flying
#[path = "air.rs"]
pub mod air;
#[path = "race.rs"]
pub mod race;
/// Reach the goal
#[path = "goal.rs"]
pub mod goal;
/// Lives, a custom game's rule
#[path = "lives.rs"]
pub mod lives;
/// Minimum ping, a custom game's setting
#[path = "minping.rs"]
pub mod minping;
/// Spare balls, a custom game's rule
#[path = "spares.rs"]
pub mod spares;
/// Party mode, a custom game's mini-game rounds
#[path = "party.rs"]
pub mod party;
/// conveyors, sand and the elastic band
/// water tiles and pools (wading)
#[path = "water.rs"]
pub mod water;
/// contraptions' crates and movable blocks (the dynamic props)
#[path = "contraptions.rs"]
pub mod contraptions;
/// black and white holes (their pull, the white holes' cores)
#[path = "holes.rs"]
pub mod holes;
#[path = "belts.rs"]
pub mod belts;
/// ball collisions and tagging (a custom game's rules, a map's defaults)
#[path = "ballrules.rs"]
pub mod ballrules;
/// Stomp: landing on another ball's head (a custom game's rule, a map's default)
#[path = "stomp.rs"]
pub mod stomp;
/// button walls and low walls
#[path = "bwalls.rs"]
pub mod bwalls;
/// one-way wall tiles
#[path = "oneway.rs"]
pub mod oneway;
/// timed doors
#[path = "doors.rs"]
pub mod doors;
/// swap pads
#[path = "swappad.rs"]
pub mod swappad;
/// the modes' own rules read live
#[path = "moderules.rs"]
pub mod moderules;
/// the extra powerups' power on the ball (Shrink, Grow, Feather, Bounce, Brakes, Magnet, Repel, Heavy)
#[path = "powers.rs"]
pub mod powers;
/// Rocket and Spin dash (map-placed Space powerups)
#[path = "spinrocket.rs"]
pub mod spinrocket;
/// Mine, Blink and Swap
#[path = "moves.rs"]
pub mod moves;
/// portal-sit: a ball covering a portal's exit is left alone, the ball coming out lands beside it (Classic set)
#[path = "portalsit.rs"]
pub mod portalsit;
/// portal-route: MapDef.portalRoute, a portal with several exits picking one by team, player or turn
#[path = "portalroute.rs"]
pub mod portalroute;
/// (portal-route's scenario tests: the rule is portalroute.rs's)
#[cfg(test)]
#[path = "portal_route_test.rs"]
mod portal_route_test;
/// launch-jump: a launch up (a boost pad, a bomb's blast) gives the jumps back on a gravity map (feel 7)
#[path = "launchjump.rs"]
pub mod launchjump;
/// bomb-spike: a bomb holder at a spike or a black hole's middle sets it off and lives; 1 s at gates and spikes after
#[path = "bombsave.rs"]
pub mod bombsave;
/// pad-instant: boosts, bombs and orbs back at once on a map that says so, each ball once till it leaves (MapDef.padInstant)
#[path = "pads.rs"]
pub mod pads;
/// Free for all, Bodyguards and Shuffle storm (custom rules: teamMech.ts, ballRules.ts)
#[path = "teammech.rs"]
pub mod teammech;
/// Bounciness (custom rule: rules.ts physFor, physics.ts retuneWorld)
#[path = "bounce.rs"]
pub mod bounce;
/// bouncy walls at a crawl (bouncy-soft): the lab (softbounce.rs)
#[path = "softbounce.rs"]
pub mod softbounce;
/// rubber walls and moving bouncy walls at a crawl (rubber-soft): the lab and tests (rubbersoft.rs)
#[path = "rubbersoft.rs"]
pub mod rubbersoft;
/// bouncy-level's lab and tests
#[path = "bouncylevel.rs"]
pub mod bouncylevel;
/// standing on another ball (ball-stand, gravity feel 6: ballstand.rs)
#[path = "ballstand.rs"]
pub mod ballstand;
/// the orbs' rules: Powerup pickup, Mystery changed in play, rotating orbs, unclaimed orbs changing (purules.rs)
#[path = "purules.rs"]
pub mod purules;
/// Tethers: the rule and MapDef.tether (shared/tether.ts: tether.rs)
#[path = "tether.rs"]
pub mod tether;
/// Cloak, per viewer
#[path = "cloak.rs"]
pub mod cloak;
/// what the room keeps besides the balls' state, for the bot brain (brain-fields)
#[path = "fields.rs"]
pub mod fields;
/// abilities (Heavy, its meter, the keys, the snapshot block)
#[path = "abilities.rs"]
pub mod abilities;
/// the modes' bots in the bot brain
#[path = "modebrain.rs"]
pub mod modebrain;
/// the Arrows ability: shots, flights, hits, pops, the state's list and the snapshot's block
#[path = "arrows.rs"]
pub mod arrows;
#[path = "brainx.rs"]
pub mod brainx;
/// Boost: the meter, the Boost key's thrust, the pads
#[path = "boost.rs"]
pub mod boost;
/// item pads: Dash, Blink, Bomb and Mine on the Item key
#[path = "items.rs"]
pub mod items;
/// tilt switches and the Tilt item's tilt (rust-pads-1)
#[path = "tiltsw.rs"]
pub mod tiltsw;
/// side-view gravity maps' bots in the bot brain
#[path = "gravbrain.rs"]
pub mod gravbrain;
/// multi-layer maps: floors and planes, stairs, portals and links between layers
#[path = "layers.rs"]
pub mod layers;

/// a button hold's presser who left (hold_ghosts' index past this): update_switches
pub(crate) const GHOST: usize = 1 << 24;
pub const BF_ALIVE: u8 = 1;
pub const BF_RED_FLAG: u8 = 2;
pub const BF_BLUE_FLAG: u8 = 4;
pub const BK_SHIELD: u8 = 0x80;
/// the key bits a ball's record carries (its byte 18, beside BK_SHIELD and the block bits)
pub const SNAP_KEYS_LOW: u32 = 31;
/// the extra keys block (SNAP_XK_MARK) carries a ball's keys from this bit up, eight of them
pub const SNAP_XK_SHIFT: u32 = 7;
/// every key bit a snapshot carries of a ball, to any viewer that is sent the ball (the rest, the ability keys among
/// them, never leaves the room): what keys ahead may relay (keysahead.rs)
pub const SNAP_KEYS: u32 = SNAP_KEYS_LOW | (0xff << SNAP_XK_SHIFT);
pub const SNAP_HEADER: usize = 11;
pub const SNAP_BALL: usize = 23;
/// a ball in the air's block after its record: z and vz (protocol.ts SNAP_AIR, BF_AIR)
pub const SNAP_AIR: usize = 8;
pub const BF_AIR: u8 = 128;
/// the air jumps block's mark (j3aj): the ids of the balls in an engine flight whose air jump is used (j3_aj_block)
pub const SNAP_AJ_MARK: u8 = 0xb1;

#[derive(Clone, Debug)]
pub struct Player {
    pub id: u8,
    /// a spare ball (spares.rs): on a team, nobody drives it, never counted as a player
    pub spare: bool,
    pub team: u8,
    pub h: i32,
    pub alive: bool,
    pub carrying: i32,
    pub shield_until: u32,
    pub keys: u32,
    /// (inputTick) the ball's velocity before this tick's input and step
    pub pvx: f64,
    pub pvy: f64,
    /// (inputTick p.px, p.py) where the ball was before this tick's step: a gate pop stops it where it first touched
    pub ppx: f64,
    pub ppy: f64,
    /// the portal it came out of, locked until it has rolled off it (Room's portalLock; -1 none)
    pub portal_lock: i32,
    /// each powerup's end tick (Player.pu: 0 none), by POWERUPS index
    pub pu: [u32; 29],
    /// the orbs this ball is in (puEnterLive.ts: taken only by rolling in)
    pub pu_in: Vec<usize>,
    /// the instant pads (boosts, bombs) this ball set off and has not left yet (pads.rs)
    pub pad_in: Vec<usize>,
    /// (physics.ts BallPower.action) the action key held at the last input: a press is fresh when it wasn't
    pub action: bool,
    /// when each powerup was picked up (Player.puAt), for which Space powerup fires first
    pub pu_at: [u32; 29],
    /// (BallPower) ticks still paralyzed by a Shock, and still slowed by a Slow-mo
    pub stun: u32,
    pub slow: u32,
    /// ticks still frozen solid by a Freeze Bomb, and whether its mass is ICE_MASS now (physics.ts iced)
    pub frozen: u32,
    pub iced: bool,
    /// Dash: charges left, and the rest before the next (BallPower dash, dashCd)
    pub dash: u32,
    pub dash_cd: u32,
    /// Oil: slicks left to drop, and how oily the ball is (it leaves a trail while above 0)
    pub oil: u32,
    pub oily: u32,
    /// Sitter: blocks left to drop
    pub sit: u32,
    /// Grapple: hooks left, and the hook out (x, y, rope length, the tick it lets go)
    pub grapple: u32,
    pub hook: Option<(f64, f64, f64, u32)>,
    /// overtime: this player's pops so far (each makes the next respawn 3 s longer), and the Juke Juice end it had of
    /// its own before overtime's (None: overtime's Juke Juice isn't on)
    pub ot_pops: u32,
    pub ot_juke_own: Option<u32>,
    /// Room's swapSafe: no tag counts before this tick (a Shock that saved its holder)
    pub swap_safe: u32,
    /// Room's gatePass: a bomb that went off in a gate (or a Rolling Bomb at a spike) buys this long through gates
    pub gate_pass: u32,
    /// bomb-spike: a Rolling Bomb that went off at a gate, a spike or a black hole buys this long through spikes and
    /// black holes (Freeze Bomb and Shock never set it: bombsave.rs)
    pub spike_pass: u32,
    pub respawn_at: u32,
    pub next_spawn: Option<(f64, f64)>,
    /// Choose your spawn (rules.rs spawnPick): the team spawn picked while popped, its feature index (Player.spawnChoice)
    pub spawn_choice: Option<usize>,
    pub spawn_shown: bool,
    pub shape: i32,
    pub cat: i32,
    pub mask: i32,
    pub group: i32,
    pub mass: f64,
    pub inertia: f64,
    /// when its body was made (the world's body list is newest first; a freed handle is used again, so the handle
    /// doesn't tell)
    pub born: i64,
    /// its loadout and its messages' state (msgs.rs)
    pub ext: msgs::ExtCell,
    /// its own mass and inertia (resetMassData's), for when it thaws
    pub base_mass: f64,
    pub base_inertia: f64,
    /// a bot: its level (its keys come from the bot brain); its name; the tick it joined
    pub bot: Option<String>,
    pub name: String,
    pub joined: u32,
    /// watching only because the teams were full: the next open seat is theirs (Player.waiting)
    pub waiting: bool,
    /// a gravity map's jumps and gravity powerups (gravity.rs)
    pub gj: gravity::GBall,
    /// the ball's power from its extra powerups (powers.rs)
    pub pw: powers::Pw,
    /// its hazard state: a shock floor's rearm, the spike switch it is on (traps.rs)
    pub hz: traps::BallHz,
    /// its team rules' state (guardReady: teammech.rs)
    pub tm: teammech::TmBall,
}

/// constants.ts POWERUPS, in order (a powerup orb's state is 1 + its index)
pub const POWERUPS: [&str; 29] = ["grip", "blast", "hunter", "freeze", "invis", "shrink", "grow", "light", "dash", "magnet", "repel", "bouncy", "brake", "oil", "mine", "blink", "swap", "grapple", "shock", "sitter", "triple", "walljump", "glide", "pound", "jet", "slowmo", "heavy", "rocket", "spin"];
pub const PU_GRIP: usize = 0;
pub const PU_BLAST: usize = 1;
pub const PU_HUNTER: usize = 2;
pub const PU_FREEZE: usize = 3;
pub const PU_SHOCK: usize = 18;
pub const PU_SLOWMO: usize = 25;
pub const PU_DASH: usize = 8;
pub const PU_OIL: usize = 13;
pub const PU_SITTER: usize = 19;
pub const PU_GRAPPLE: usize = 17;
/// constants.ts POWER_GROUPS' Space groups in order (moves, then bombs): spaceOrder's candidates
pub(crate) const SPACE_KINDS: [&str; 16] = ["dash", "blink", "grapple", "brake", "swap", "oil", "sitter", "jet", "heavy", "rocket", "spin", "blast", "freeze", "shock", "mine", "slowmo"];
/// SPACE_KINDS' POWERUPS indexes and action codes, worked out when the program is built (act reads them every tick for
/// every ball)
const SPACE_IX: [usize; 16] = {
    let mut t = [0; 16];
    let mut i = 0;
    while i < 16 {
        t[i] = pu_ix(SPACE_KINDS[i]);
        i += 1;
    }
    t
};
const SPACE_ACT: [u32; 16] = {
    let mut t = [0; 16];
    let mut i = 0;
    while i < 16 {
        t[i] = act_of(SPACE_KINDS[i]);
        i += 1;
    }
    t
};
/// powers.ts ACT_OF: what the action key does with each Space powerup (physics.ts ACT_*)
const fn act_of(k: &str) -> u32 {
    // (a const fn can't match on a string: the same table by bytes)
    const ACTS: [(&str, u32); 16] = [("rocket", 14), ("spin", 15), ("blast", 1), ("freeze", 1), ("dash", 2), ("brake", 3), ("mine", 4), ("blink", 5), ("swap", 6), ("oil", 7), ("grapple", 8), ("shock", 9), ("sitter", 10), ("jet", 11), ("slowmo", 12), ("heavy", 13)];
    let mut i = 0;
    while i < ACTS.len() {
        let (a, b) = (ACTS[i].0.as_bytes(), k.as_bytes());
        if a.len() == b.len() {
            let mut j = 0;
            while j < a.len() && a[j] == b[j] {
                j += 1;
            }
            if j == a.len() {
                return ACTS[i].1;
            }
        }
        i += 1;
    }
    0
}
/// constants.ts POWER, the parts ported
const POWER_SHOCK_TICKS: u32 = 90;
const POWER_SHOCK_RADIUS: f64 = 4.25;
const POWER_SHOCK_SAFE: u32 = 30;
const POWER_SLOW_TICKS: u32 = 150;
const POWER_SLOW_RADIUS: f64 = 4.5;
const POWER_SLOW_MAX: f64 = 0.45;
const POWER_SLOW_ACCEL: f64 = 0.45;
const POWER_SLOW_BLEED: f64 = 12.0;
const POWER_FREEZE_TICKS: u32 = 90;
const POWER_FREEZE_RADIUS: f64 = 4.25;
/// physics.ts ICE_MASS: a frozen ball's mass for the step
const ICE_MASS: f64 = 1e4;
const POWER_DASH_CHARGES: u32 = 2;
const POWER_DASH_SPEED: f64 = 11.0;
const POWER_DASH_COOLDOWN: u32 = 24;
/// (constants.ts POWER.oilCharges: 3 a pickup since oil-3, as before oil-2's 2)
pub(crate) const POWER_OIL_CHARGES: u32 = 3;
const POWER_OIL_RADIUS: f64 = 1.5;
const POWER_OIL_TICKS: u32 = 480;
const POWER_OILY_STEP: u32 = 8;
const POWER_OILY_STEPS: u32 = 15;
const POWER_TRAIL_TICKS: u32 = 150;
/// constants.ts SITTER
/// constants.ts TEAM_MECH.grapple and TETHER (the rope)
const GRAPPLE_RANGE: f64 = 8.0;
const GRAPPLE_LIFE: u32 = 240;
const GRAPPLE_CHARGES: u32 = 3;
const GRAPPLE_SLACK: f64 = 0.6;
const GRAPPLE_MIN_LEN: f64 = 1.2;
const GRAPPLE_BREAK_PAST: f64 = 3.0;
const GRAPPLE_COOLDOWN: u32 = 12;
const TETHER_SPRING: f64 = 6.0;
const TETHER_DAMPING: f64 = 1.5;
const TETHER_BIAS: f64 = 10.0;
const TETHER_REEL: f64 = 4.0;
const SITTER_HALF: f64 = 0.42;
const SITTER_GAP: f64 = 0.06;
const SITTER_LIFE: u32 = 1200;
const SITTER_CHARGES: u32 = 3;
const SITTER_MOST: usize = 3;
/// a Sitter's block (shared/sitter.ts SitterState) and its static body
#[derive(Clone, Debug)]
pub struct Sitter {
    pub n: u32,
    pub id: u8,
    pub team: u8,
    pub x: f64,
    pub y: f64,
    pub die: u32,
    pub h: i32,
    pub sh: i32,
    /// its layer (a multi-layer map's: layers.rs)
    pub l: u8,
}

/// a map feature the room plays (parseMap's, in its order): what it is, where, and its state (Room.feat: s on or the
/// powerup's kind, u when it comes back)
#[derive(Clone, Debug)]
pub struct Feat {
    pub kind: FeatKind,
    pub team: u8,
    pub cx: f64,
    pub cy: f64,
    pub s: u32,
    pub u: u32,
    /// its own time to come back in ticks (MapDef.tileRest: -1 never), else the game's
    pub rest: Option<i64>,
    /// its tile
    pub x: i32,
    pub y: i32,
    /// a gate: its own state's code (GATE_CODE of gateDefault), whether a press turns it the presser's color
    /// (gatePressed 'team', every gate tile's), and its triangle (a diagonal gate: 7 9 1 3)
    pub gate_default: u32,
    pub diag: Option<char>,
    /// a button: what it sets off (gates, bombs: MapDef.links), and how long it stays pressed after the last ball
    /// leaves (MapDef.buttonHold, in ticks; -1 the rest of the game, 0 not at all)
    pub targets: Vec<usize>,
    pub hold: i64,
    /// a portal: where it sends you (its tile) and the portal there, or its weighted one-way exits
    pub to: Option<(f64, f64)>,
    pub pair: Option<usize>,
    pub exits: Vec<Exit>,
    /// a powerup orb's own picks (MapDef.puPick / puPickAll), POWERUPS indices
    pub pick: Vec<usize>,
    /// a rotating orb's turn in ticks (MapDef.puRotate; 0 none: purules.rs)
    pub rot: u32,
    /// a button wall: shut until a button is held ('d'), else open until one is ('D')
    pub shut_first: bool,
    /// a multi-layer map: the layer it's on, and a portal's trip's (layers.rs)
    pub layer: u8,
    pub to_layer: u8,
    /// a portal with 2 to 8 exits: how it picks (portalroute.rs: 0 by weight, team, turn; a Turn portal's counts are
    /// each ball's, PlayerExt.turns)
    pub route: u8,
}
#[derive(Clone, Debug)]
pub struct Exit {
    pub to: (f64, f64),
    pub w: f64,
    pub pair: Option<usize>,
    pub to_layer: u8,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FeatKind {
    Spawn,
    Flag,
    Boost,
    Bomb,
    Button,
    Gate,
    Portal,
    Spike,
    Speed,
    Endzone,
    Powerup,
    /// a rally ball tile: on a map that isn't rally's, a mars ball starts there (mars.rs); nothing else
    Rally,
    /// the egg's tile (an Eggball map's: egg.rs); nothing to a ball
    Egg,
    /// a bumper post ('O': bumpers.rs): a static post that kicks a ball touching it straight out
    Bumper,
    /// a crumbling floor patch ('÷': traps.rs): s 1 once set off at tick u
    Crumble,
    /// a button wall ('d' shut first, 'D' open first: bwalls.rs): s 1 shut
    Bwall,
    /// a checkpoint ('c', gravity maps: cps.rs); plain floor top-down
    Checkpoint,
    /// a timed door ('t', 'T': doors.rs): s 1 always
    Door,
    /// a swap pad ('-': swappad.rs): s 1 ready, 0 resting; its pair from `portals`
    Swappad,
    /// a portal exit ('P': plain floor where one-way trips may land, by `oneWay`); nothing to a ball
    Exit,
    /// the hazards' (traps.rs): a laser or spike trap (s: its button held, or set off, at u), a track (its clock,
    /// tracks.rs), the spike blocks' on/off state (spikes.rs)
    Laser,
    Trap,
    Track,
    Spikesw,
    /// a wired yellow spike block (spikes.rs): s its buttons held, u the tick that changed
    Sblock,
    /// a white hole ('w' or a free object: holes.rs): it pushes, its core is a body; nothing in tileRules
    Whitehole,
}

#[derive(Clone, Debug)]
pub struct Flag {
    pub fi: i32,
    pub team: u8,
    pub cx: f64,
    pub cy: f64,
}

#[derive(Clone, Debug)]
pub enum Event {
    Grab { id: u8, flag: i32 },
    Cap { id: u8, team: u8 },
    Pop { id: u8, by: Option<u8>, cause: &'static str },
    Kiss { a: u8, b: u8 },
    /// a respawn spot shown, with when when the wait is longer than the usual (overtime's, a bench) and why
    /// (l: the spot's layer, a multi-layer map's: layers.rs)
    SpawnAt { id: u8, x: f64, y: f64, l: u8, at: Option<u32>, why: Option<&'static str> },
    Ret { flag: i32, by: Option<u8> },
    /// (q: one of everyone's spawns at once, a new map or a new game: no flash, room.ts quietSpawns)
    Spawn { id: u8, q: bool },
    Golden { id: u8, cr: Option<u32>, test: bool },
    Boost { id: u8, f: usize },
    Bomb { f: usize, x: f64, y: f64 },
    Pu { id: u8, kind: usize, rep: Vec<usize> },
    Blast { id: u8, x: f64, y: f64 },
    Freeze { id: u8, x: f64, y: f64 },
    /// a tile oiled (a slick dropped, or an oily ball's trail: tr) until a tick; t the team it spares
    Oil { id: u8, x: i64, y: i64, until: u32, tr: bool, t: u8 },
    Sitter { id: u8, x: f64, y: f64 },
    Hook { id: u8, x: f64, y: f64 },
    /// a Shock or a Slow-mo going off ("shock", "slowmo"): the balls it caught, in the world's body list order
    Area { kind: &'static str, id: u8, x: f64, y: f64, hit: Vec<u8> },
    PuEnd { id: u8, kind: usize },
    /// x: a routed portal's exit index (portalroute.rs), else -1 and not sent
    Portal { id: u8, from: usize, to: i64, x: i8 },
    Feat { i: usize, s: u32, u: u32 },
    /// something the prototype doesn't play (a tag that would pop a carrier)
    /// a horn, an emote, a team switch in a live game (msgs.rs)
    Horn { id: u8, horn: String },
    Spray { id: u8, x: f64, y: f64, mark: String, tint: Option<String> },
    Emote { id: u8, e: String },
    Petted { id: i16, by: u8 },
    Fetched { id: i16, by: u8, x: f64, y: f64 },
    /// an egg thrown for show (msgs.rs egg_toss): who, from where, the angle, the tick
    EggToss { id: u8, x: f64, y: f64, a: f64, at: u32 },
    Fun { id: u8, f: &'static str, to: Option<u8> },
    Switch { id: u8, team: u8, help: bool },
    /// a ball handed over (seathold.rs: a bot takes a leaver's, a player takes a bot's): who has it now, from whom
    Spare { id: u8, from: u8, x: f64, y: f64, pu: Vec<(usize, u32)> },
    /// the Switch ball key found no spare to take (spares.rs)
    SpareMiss { id: u8 },
    /// the egg changed hands (egg.rs): how, whose it is now (or who threw or dropped it), from whom
    Egg { how: &'static str, id: u8, by: Option<u8> },
    /// a kick of Rally's big ball (rally.rs): who, where it was struck, the big ball's middle, how hard
    Kick { id: u8, x: f64, y: f64, bx: f64, by: f64, s: f64 },
    /// a mode's moment (infect.rs: a survivor turned, by whom; n: a race's line or lap)
    Mode { what: &'static str, id: u8, by: Option<u8>, n: Option<i64> },
    /// a gravity powerup's moment (gravity.rs: an air jump, a wall kick, a jet, a pound's landing), where
    Gpu { id: u8, what: &'static str, x: f64, y: f64 },
    /// a Mine going off (moves.rs: a bomb with no feature, f -1)
    MineBomb { x: f64, y: f64 },
    /// a blink's warp (moves.rs)
    Blink { id: u8, x0: f64, y0: f64, x1: f64, y1: f64 },
    /// a Swap done (moves.rs): who, with whom, where each landed; or nobody in range
    Swapped { id: u8, to: u8, ax: f64, ay: f64, bx: f64, by: f64 },
    SwapPad { a: u8, b: u8, ax: f64, ay: f64, bx: f64, by: f64, pads: (usize, usize) },
    SwapMiss { id: u8 },
    /// Boostball's goal shockwave from the net's middle (boostball.rs)
    BbBlast { x: f64, y: f64, r: f64, team: u8 },
    /// an event the room writes whole (teammech.rs: guard, guardSave, shuffleWarn, shuffle)
    Json(String),
    Unported(String),
}

pub struct Room {
    pub sim: Sim,
    /// the extra powerups' room state: Mines, blinks this tick (powers.rs, moves.rs)
    pub pz: powers::RoomPowers,
    /// the team rules: bodyguard links, the shuffle storm's warning (teammech.rs)
    pub tm: teammech::TeamMech,
    /// Stomp: each ball's last spawn and next allowed stomp (stomp.rs)
    pub stomp: stomp::StompBooks,
    /// the orbs' rules: when each orb last appeared (purules.rs)
    pub pr: purules::PuRules,
    /// tethers: who is roped to whom, the world's pairs, the buddy bots (tether.rs)
    pub tth: tether::Tethers,
    /// the map's mars balls (mars.rs)
    pub mars: Vec<crate::mars::Mars>,
    /// the last person just left (Room.onPeopleGone): net.rs sends the report at once
    pub people_gone: bool,
    /// away (idle.rs away_tick): the last tick a person on a team had given input lately, or the game wasn't live
    pub away_seen: u32,
    pub tick: u32,
    pub players: Vec<Player>,
    pub flags: Vec<Flag>,
    pub feats: Vec<Feat>,
    /// each cell's features, by index (parseMap's byCell)
    pub by_cell: Vec<Vec<usize>>,
    pub w: i32,
    pub h: i32,
    pub carrier: Vec<(i32, u8)>,
    pub score: [u32; 2],
    pub events: Vec<Event>,
    pub accel: f64,
    pub max_speed: f64,
    pub damping: f64,
    pub flag_radius: f64,
    pub ball_radius: f64,
    pub grab_shield: u32,
    pub contacts: Vec<(u8, u8)>,
    pub body: Vec<u8>,
    /// Math.random as the TypeScript room's (perf-tick.ts's seeded mulberry32), from where its setup left it
    pub seed: u32,
    /// each team's spawns: centre and spread (a spawn area's own, else PHYS.spawnSpread)
    /// (green's and gold's too: MapDef.tileTeam makes a spawn tile theirs, fourteams)
    pub spawns: [Vec<(f64, f64, f64)>; 5],
    /// each spawn's feature index, beside spawns (Feature.i: Choose your spawn's pick, rules.rs spawnPick)
    pub spawn_fi: [Vec<usize>; 5],
    /// each spawn's weight, beside spawns (Feature.weight, MapDef.spawnOpts w else spawnAll's; 1 without one)
    pub spawn_w: [Vec<f64>; 5],
    /// the map's tiles, a char each (some tiles aren't ASCII: the neutral speed tile ±)
    pub grid: Vec<Vec<char>>,
    pub phys: Phys,
    /// physics.ts touchVel: each ball's speed, spin and place as its last touch with another ball began, and the step
    touch_vel: std::collections::HashMap<i32, (u64, f64, f64, f64, f64, f64)>,
    /// tag-met: a tag counted while the two balls still touch from an earlier step (a carrier's grab shield or a swap's
    /// safe time ran out on them, a ball came onto their floor) pushes the popper as a tag on the step they met would have (poost_tag_order, touch_met); false: the
    /// whole pop push on top of the contact, as before (tests' control)
    pub(crate) tag_met: bool,
    /// tag-met: each two balls' meeting, kept until they come apart (touch_pairs_note, touch_pairs_keep): both balls'
    /// touch_vel notes as the touch between them began last (the lower handle's note first), so a third ball touching
    /// either after they met (Neutral flag's chasers on a carrier) leaves it
    touch_pair: std::collections::HashMap<(i32, i32), [(u64, f64, f64, f64, f64, f64); 2]>,
    /// portal-sit-2's window (portalsit.rs): an arrival on a back side and its sitter (ids) cannot tag each other until
    /// the tick
    pub(crate) sit_window: Vec<(u8, u8, u32)>,
    dice_drawn: bool,
    /// Room.gateButtons: each wired gate (in the order buttons name them) and its buttons
    gate_buttons: Vec<(usize, Vec<usize>)>,
    /// this tick's presses: per button, the balls on it in tile-rule order (Room.tileRules' `pressed`)
    pressed: Vec<Vec<usize>>,
    /// Room.buttonHolds: a held button's last pressers and the tick it lets go (u32::MAX: never); a presser who left
    /// since is GHOST + its place in hold_ghosts, still holding it as the Node room's Player object does
    button_holds: std::collections::HashMap<usize, (Vec<usize>, u32)>,
    /// the balls gone from the room while their press still holds a button (id, team): room.ts buttonHolds keeps the
    /// leaver's Player in `by`, so the button stays down until the hold ends and a gate counts the leaver's team
    hold_ghosts: Vec<(u8, u8)>,
    /// Room.pressSince: per button, when each ball now on it got there (ball id, tick; in the order they came)
    press_since: std::collections::HashMap<usize, Vec<(u8, u32)>>,
    /// Room.gateBy: per gate, the balls whose press made it what it is, newest press first
    gate_by: std::collections::HashMap<usize, Vec<usize>>,
    /// Neutral flag mode (MapDef.mode 'nf'): grab the neutral flag, score it in an end zone
    nf: bool,
    /// MapDef.scoreIn 'own': each team scores in its own end zone (else the other team's)
    score_in_own: bool,
    /// Room.flagLock: no neutral grab before this tick
    pub flag_lock: u32,
    /// a private Neutral flag game's flag reset (settings.flagReset), in ticks: the wait after a capture
    flag_reset: u32,
    /// PHYS.spawnSpread: a spawn's spread when it has none of its own (a flag or end zone stood in for spawns)
    spawn_spread: f64,
    /// the powerups this game gives (Room.puKinds), POWERUPS indices, and whether an orb is taken only by rolling in
    pu_kinds: Vec<usize>,
    pu_roll_in: bool,
    /// Room.puNext: each empty orb's next powerup
    pu_next: std::collections::HashMap<usize, usize>,
    /// a public room's next game (nextgame.rs): the rotation and its maps, the vote, the next map, fresh teams
    pub next: nextgame::Next,
    pub admin: adminset::AdminRoom,
    /// a custom game's code, password, co-hosts and its maps asked of World (custom.rs)
    pub custom: custom::CustomRoom,
    /// what the room says (msgs.rs): to everyone (None; the replay tap sees it) or to one player; the clock its
    /// messages read (ms since the epoch, Date.now); the votes to skip this map
    pub out: Vec<(Option<u8>, String)>,
    /// players the room put out whose sockets the server closes, with the line they're told (id, joined, message)
    pub closes: Vec<(u8, u32, &'static str)>,
    /// the golden ball (golden.rs): 1 in this many spawns (0: never, as in a recording, which turns it off), and the
    /// accounts' grants for the server to ask World (id, joined, life, user)
    pub golden_odds: f64,
    pub golden_asks: Vec<(u8, u32, u32, i64)>,
    pub now_ms: f64,
    /// the update hold (updatehold.rs): World's next scheduled site update, from the report's answer
    pub update: updatehold::UpdateHold,
    skip_votes: Vec<u8>,
    /// the chat guard (chat.rs)
    pub guard: chat::Guard,
    /// the oiled tiles (physics.ts Extras.oil, by cell): until, by, trail, the team it spares; this tick's drops
    oil: std::collections::HashMap<i64, (u32, u8, bool, u8)>,
    drops: Vec<(f64, f64, u8, u8)>,
    /// the Sitter blocks out (Room.sitters) and the last one's number
    sitters: Vec<Sitter>,
    sit_n: u32,
    /// the game's phase (PHASE_*), when it ends (0 never: overtime), the field held still from this tick once over
    pub phase: u8,
    pub phase_ends: u32,
    end_hold_at: u32,
    end_still: bool,
    /// the settings: minutes a game lasts, the cap limit and the mercy lead (0 none)
    time_limit_min: u32,
    /// the game's length in ticks: time_limit_min's, or a part-minute length a league match's base gives (1.5 min:
    /// room.ts phaseEnds = timeLimitMin * 60 * TICK_RATE; limit_ticks_of)
    time_limit_ticks: u32,
    cap_limit: u32,
    mercy: u32,
    /// the bot brain's link (brain.rs), the map and settings it's sent, and whether the room is private
    pub brain: Option<crate::brain::Link>,
    map_def: Value,
    /// this tick's instant pads (pads.rs)
    pads: pads::Pads,
    /// what is launching balls in this Room.explode (launchjump.rs)
    launch: launchjump::Launch,
    settings: Value,
    is_private: bool,
    /// the seats: balls a side (settings.teamSize), whether a private game fills with bots (settings.bots)
    team_size: usize,
    private_bots: bool,
    /// how many of `events` the last tick made (the rest came between ticks)
    last_step_events: usize,
    /// the play of the game (highlights.rs), when its clips go out (an end + 1.5 s) and when the game ended
    highlights: crate::highlights::Highlights,
    potg_at: u32,
    end_tick: u32,
    /// the clips' message for everyone, the tick it went out
    pub potg_out: Option<String>,
    /// the end's result message, the tick it went out
    pub end_out: Option<String>,
    /// the game's record for World (records.rs): kept during the game, sent at its end, each person's end from the
    /// answer
    pub rec: records::Rec,
    /// ranked games (ranked.rs): this game's marks, the concede vote, the salt for network hashes; `rated` due after
    /// this tick's snapshot
    pub ranked: ranked::Ranked,
    rated_due: bool,
    /// (compare) a recording that doesn't log each person's `rated`: none said
    pub no_rated: bool,
    /// (a brain that answers inside its send: a room in the player's own browser, room-wasm) the state goes to the brain
    /// before the step's inputs and the step (`brain_tick_now`, its host's call), not at the step's end, as room.ts
    /// brainNow: a bot that joined between steps thinks on the tick the TypeScript room's would. Off on the servers.
    pub brain_now: bool,
    /// seats across drops and leaves (seathold.rs)
    pub seats: seathold::Seats,
    /// the room can't think for its bots when the brain's keys aren't fresh (Room.brainBusy: the Rust room never can;
    /// a recording says what its TypeScript room was told)
    pub brain_busy: bool,
    /// (tb-rooms serve) bots whose brain never answered stand still forever where a TypeScript room thinks for them:
    /// after BRAIN.hold ticks of that they count as having had their brain, and leave until it answers
    pub no_thinking: bool,
    /// the state, players list and scoreboard as this tick's snapshot left them, when the brain's tick then changed
    /// the bots (the TypeScript room sends them before its BrainLink.tick)
    views: Option<[Value; 3]>,
    /// an init went out since the last players list (its players are the room's now, not the last list's): the next
    /// players list goes whole to every page, a players-diff page too (session.rs TickOut, PLAYERS_DIFF)
    pub pd_full: bool,
    /// the players list as last written and what it was written from (statemsg.rs players_into: written again only when
    /// a player's ExtCell is marked or another input differs)
    pub(crate) pl_cache: statemsg::PlCache,
    /// what each viewer is not sent this tick, as its snapshot left the room (viewfilter.rs): (viewer, event indices)
    view_hide: Vec<(u8, Vec<usize>)>,
    /// teammates' aims (teamaim.rs): what each person's page sent, each team's block this tick
    pub team_aim: teamaim::TeamAim,
    pub carry: carry::Pending,
    /// a multi-layer map's layers (layers.rs; None on a map with one)
    pub layers: Option<layers::Layers>,
    /// the end screen's thumbs-up and claps, and the room's writes for World (kudos.rs)
    pub kudos: kudos::Kudos,
    /// the vote kick (votekick.rs)
    pub vk: votekick::VoteKick,
    pub fun: funitems::FunUse,
    /// staff in the game: cheating calls, networks banned here, a game staff ended, a closed room (staff.rs)
    pub staff: staff::StaffRoom,
    /// groups in this game (groups.rs)
    pub groups: groups::Groups,
    /// the Duel line and a duel's leaver (duel.rs)
    pub duel: duel::DuelRoom,
    /// the bots' chat lines (botchat.rs), made when a person first plays here
    bot_chat: Option<botchat::BotChat>,
    /// the players list as voice last synced on it (voice.rs)
    voice_pl: String,
    /// inside step(): Date.now() is the tick's (date_now)
    pub(crate) in_step: bool,
    /// Eggball (egg.rs): the map's egg, when it's an Eggball map
    pub eggs: egg::Eggs,
    /// Rally (rally.rs): the map's big ball, when it's a Rally map
    pub rally: rally::Rally,
    /// Infection (infect.rs): the mode's rules, on an Infection map
    pub infect: Option<infect::Infect>,
    pub hang_petted: Vec<(u8, f64)>,
    /// go-to (hang.rs go_to_ball): when each player last went to another player's ball (ms)
    pub hang_went: Vec<(u8, f64)>,
    pub hang_fetched: Vec<(u8, f64)>,
    pub hang_fetch_pets: Vec<(i16, f64)>,
    pub hang_nearby: Option<bool>,
    /// Home's Hangout rooms and places (hangrooms.rs): room.ts hangout, placeOwner, freePlaying and hangMaps
    pub hangout: bool,
    /// the seats a side World's setup asked for, read as the room is made one
    pub hang_side: u64,
    pub place_owner: Option<i64>,
    pub free_playing: bool,
    pub hang_maps: Option<hangrooms::HangMaps>,
    /// a sandbox (sandbox.rs): Room.sandbox, its tools' state and the room's speed
    pub sandbox: Option<Box<sandbox::Sandbox>>,
    /// a local game's scenario (scenario.rs): set only by the room in the browser (room-wasm), never on a server
    pub scenario: Option<scenario::Scenario>,
    /// the page's predictor's own state (predict.rs PredRoom): set only on a predictor's room (room-wasm pred_*), never
    /// on a server. With it step_move plays the page's powers as the page gives them (Room.act is the page's, no
    /// powerup's end or Space's order runs, the room-only Space acts don't run) and its mines and Sitter blocks as the
    /// page's world has them
    pub pred: Option<Box<predict::PredRoom>>,
    /// Light trails (trails.rs): the mode's rules, on a Light trails map
    pub trails: Option<trails::Trails>,
    /// Knockout, the main mode (knock.rs)
    pub knock: Option<knock::Knock>,
    /// a Party mini-game (mini.rs), on a mini-game map whose game tb-rooms plays
    pub mini: Option<mini::Mini>,
    /// the map's bumper posts (bumpers.rs)
    pub bumpers: crate::bumpers::Bumpers,
    /// the map's belts, sand and bands (belts.rs)
    pub belts: Option<belts::Belts>,
    /// the map's water tiles and pools (water.rs)
    pub water: Option<water::Water>,
    /// the map's crates and movable blocks (contraptions.rs)
    pub ct: Option<Box<contraptions::CtWorld>>,
    /// the ball pit's balls (pit.rs)
    pub pit: Option<pit::PitWorld>,
    /// the map's cannons, and where each live ball was before this step (cannon.rs)
    pub cannons: Vec<cannon::Cannon>,
    pub cannon_pre: Vec<(i32, f64, f64)>,
    /// the map's black and white holes (holes.rs)
    pub holes: Option<holes::Holes>,
    /// the map's button walls' bodies (bwalls.rs)
    pub bwalls: Vec<bwalls::BWall>,
    /// the map's timed doors (doors.rs)
    pub doors: doors::Doors,
    /// the map's deadly drawn walls' edges (drawn.rs)
    pub deadly: Option<crate::cad::DeadlyIndex>,
    /// hops so far (jump.rs; compare's line)
    pub hops: u32,
    /// today's hop flight steps (jump.rs jump_after_step; 0 with the Jump 3D rule on)
    #[cfg(all(feature = "space", floor_only))]
    pub hop_steps: u32,
    /// the floor and the Space (engine/, port M5): made on the first tick the Jump 3D rule is on, never otherwise
    #[cfg(all(feature = "space", floor_only))]
    pub eng: Option<Box<crate::engine::Engine>>,
    /// the crumbling floor (traps.rs)
    pub traps: traps::Traps,
    /// Race (race.rs): the mode's rules, on a Race map
    pub race: Option<race::Race>,
    /// Reach the goal (goal.rs): the map's rules, on a flag map with MapDef.goal
    pub goal: Option<goal::Goal>,
    /// Lives (lives.rs): a custom game's rule
    pub lives: lives::Lives,
    /// the spare balls in the room (Room.spareN, spares.rs)
    pub spare_n: usize,
    /// Party mode (party.rs)
    pub party: party::Party,
    /// the map's script (scriptroom.rs), on a map with one
    pub script: Option<Box<scriptroom::ScriptKeep>>,
    /// ticks each team held a flag this game (holdwin.rs)
    pub hold: [u32; 2],
    /// clutch time's hard cap tick while it's on, else 0 (clutch.rs)
    pub clutch_ends: u32,
    /// green's and gold's points (3 and 4 teams: fourteams.rs), and the teams the bots were last balanced for
    pub score34: [u32; 2],
    pub last_teams: usize,
    /// the bot policy's level cap (botcaps.rs)
    pub caps: botcaps::BotCaps,
    /// a side-view gravity map (gravity.rs)
    pub grav: Option<gravity::Grav>,
    /// the map's springs and fans (gpieces.rs)
    pub pieces: Option<gpieces::Pieces>,
    /// timed runs on a course map (runs.rs)
    pub runs: runs::Runs,
    /// a private room's clears for publishing (clears.rs)
    pub clears: clears::Clears,
    /// a group's custom game while its group lives on: the leader's map, settings, co-leaders and map queue (grouplive.rs)
    pub group: grouplive::GroupLive,
    /// Room.playtest: the editing session a group playtest's room was made for (playtest.rs)
    pub playtest: Option<String>,
    /// team checkpoints' lists (cps.rs)
    pub cps: cps::TeamCps,
    /// the map's free objects' features and blink rule (freeobjs.rs)
    pub fo: crate::freeobjs::FreeObjs,
}
const BOT_PETS: [&str; 1] = ["none"];
pub const PHASE_COUNTDOWN: u8 = 0;
pub const PHASE_PLAYING: u8 = 1;
/// a carrier tag's shove on the tagger (tag_shove_scale): its share at no closing speed, and the closing speed (tiles a
/// second) from which it is full (the feel audit's head-on meeting, both balls at 6.25, closes at 11.2 as they touch)
pub(crate) const TAG_SHOVE_MIN: f64 = 0.3;
pub(crate) const TAG_SHOVE_FULL: f64 = 11.0;
/// Classic physics' share at no closing speed: the measured classic tags (classic-feel-test's replayed tags, 124 by
/// closing speed: 1.57 m/s at 0 to 0.5 closing) give the tagger the whole shove at every closing speed, so Classic keeps it
pub(crate) const TAG_SHOVE_MIN_CLASSIC: f64 = 1.0;
/// tag-met (touch_met): how far apart, past touching, two balls' centres may have been when their noted touch began (a
/// touch begins up to a step's closing early, sim.rs touch_end: under 0.35 tiles at 20 tiles/s)
pub(crate) const TAG_MET_GAP: f64 = 0.5;
pub const PHASE_OVERTIME: u8 = 2;
pub const PHASE_ENDED: u8 = 3;
pub const PHASE_WARMUP: u8 = 4;
/// (tb-rooms serve) how long bots wait for a brain that never answered before they leave: 5 s, past a cold brain's
/// first answer (its map's bot data built) on a busy machine
const NEVER_ANSWERED: u32 = 5 * 60;
/// room.ts OT_RESPAWN_STEP (seconds), constants.ts TIMING.endScreen, endHold.ts END_FINALE_TICKS
const OT_RESPAWN_STEP: u32 = 3;
const END_SCREEN: u32 = 40 * 60;
const END_FINALE_TICKS: u32 = 60;

pub struct Phys {
    pub damping: f64,
    pub angular_damping: f64,
    pub pop_radius: f64,
    pub pop_impulse: f64,
    /// PHYS.popAll: every pop shoves the balls near it (Classic); else only a flag carrier's (TagBalls, physset.rs)
    pub pop_all: bool,
    /// PHYS.boostImpulse: what a TagBalls boost adds (boostTo 0), boostPower's share
    pub boost_impulse: f64,
    pub ball_restitution: f64,
    pub ball_friction: f64,
    pub wall_restitution: f64,
    pub wall_friction: f64,
    pub boost_to: f64,
    pub boost_radius: f64,
    pub super_boost: bool,
    pub max_speed: f64,
    pub speed_tile_max: f64,
    pub boost_cooldown: u32,
    pub bomb_radius: f64,
    pub bomb_impulse: f64,
    pub bomb_trigger: f64,
    pub bomb_cooldown: u32,
    pub button_radius: f64,
    pub gate_inset: f64,
    pub portal_radius: f64,
    pub spike_outer: f64,
    pub speed_tile_accel: f64,
    /// PHYS.ballRadius (onTeamTile's reach, whatever the ball's own size)
    pub ball_radius: f64,
    pub portal_shove_radius: f64,
    pub portal_shove_impulse: f64,
    pub portal_cooldown: u32,
    pub powerup_radius: f64,
    pub powerup_respawn: u32,
    pub powerup_first: u32,
    pub powerup_duration: u32,
    pub grip_accel: f64,
    pub grip_max_speed: f64,
    pub grip_speed_tile_accel: f64,
    pub blast_radius: f64,
    pub blast_impulse: f64,
    pub gate_pass: u32,
    pub ice_accel: f64,
    pub ice_damping: f64,
    /// PHYS.mudMax, mudDamping: mud's top speed share and drag
    pub mud_max: f64,
    pub mud_damping: f64,
    pub ice_spin_speed: f64,
    pub ice_spin_grip: f64,
    pub respawn_ticks: u32,
    pub spawn_warn: u32,
    pub thresh: f64,
}

/// a number as JavaScript writes it (Number.prototype.toString): the fewest digits that read back the same, the
/// closest of those to the exact value (ties to even), fixed notation from 1e-7 to 1e21. Rust's `{}` finds as few
/// digits but can pick the other last digit (11.469436645507813 where JavaScript writes 11.469436645507812).
pub fn js_num(v: f64) -> String {
    if v == 0.0 {
        return "0".into();
    }
    // (the quick way, for the numbers rooms write most: a whole number, or one whose shortest form has at most 15
    // significant digits, where only one decimal of that length reads back as v, so Rust's shortest digits are
    // JavaScript's; from 1e-6 below 1e21 both write it without an exponent. js_num_exact for the rest; the unit test
    // js_num_quick_is_exact checks the two agree)
    let a = v.abs();
    if (1e-6..1e21).contains(&a) {
        if v.fract() == 0.0 && a < 9.0e15 {
            return (v as i64).to_string();
        }
        let s = format!("{v}");
        let sig = s.bytes().filter(u8::is_ascii_digit).skip_while(|&c| c == b'0').count();
        if sig <= 15 {
            return s;
        }
    }
    js_num_exact(v)
}
/// js_num the long way: every finite number, by exact rounding of the shortest digit count
pub fn js_num_exact(v: f64) -> String {
    if v == 0.0 {
        return "0".into();
    }
    if !v.is_finite() {
        return if v.is_nan() { "NaN".into() } else if v > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    // how many digits: Rust's shortest form has the right count
    let short = format!("{:e}", v.abs());
    let k = short.split('e').next().unwrap().chars().filter(|c| c.is_ascii_digit()).count();
    // those digits, rounded exactly (half to even); unless that doesn't read back the same (a power of two, whose gap
    // below is half the gap above: 2^-24 is 5.960464477539063e-8, the nearer 5.960464477539062e-8 reads as the double
    // below it): then Rust's own shortest digits, the only ones of that length that do
    let exact = format!("{:.*e}", k - 1, v.abs());
    let exact = if exact.parse::<f64>().ok() == Some(v.abs()) { exact } else { short };
    let (mant, exp) = exact.split_once('e').unwrap();
    let digits: String = mant.chars().filter(|c| c.is_ascii_digit()).collect();
    let digits = digits.trim_end_matches('0');
    let digits = if digits.is_empty() { "0" } else { digits };
    let e: i32 = exp.parse().unwrap();
    let n = e + 1; // the decimal point's place after the first digit
    let kk = digits.len() as i32;
    let body = if kk <= n && n <= 21 {
        format!("{}{}", digits, "0".repeat((n - kk) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{}", "0".repeat((-n) as usize), digits)
    } else {
        let sign = if n - 1 < 0 { "-" } else { "+" };
        if kk == 1 { format!("{}e{}{}", digits, sign, (n - 1).abs()) } else { format!("{}.{}e{}{}", &digits[..1], &digits[1..], sign, (n - 1).abs()) }
    };
    if v < 0.0 { format!("-{body}") } else { body }
}
/// an event as the TypeScript room writes it in its "ev" messages (None: one the Rust room only notes)
pub fn event_json(e: &Event) -> Option<String> {
    let n = js_num;
    Some(match e {
        Event::Grab { id, flag } => format!("{{\"k\":\"grab\",\"id\":{id},\"flag\":{flag}}}"),
        Event::Cap { id, team } => format!("{{\"k\":\"cap\",\"id\":{id},\"team\":{team}}}"),
        Event::Pop { id, by: Some(b), cause } => format!("{{\"k\":\"pop\",\"id\":{id},\"by\":{b},\"cause\":\"{cause}\"}}"),
        Event::Pop { id, by: None, cause } => format!("{{\"k\":\"pop\",\"id\":{id},\"cause\":\"{cause}\"}}"),
        Event::Kiss { a, b } => format!("{{\"k\":\"kiss\",\"a\":{a},\"b\":{b}}}"),
        Event::SpawnAt { id, x, y, l, at, why } => format!("{{\"k\":\"spawnAt\",\"id\":{id},\"x\":{},\"y\":{}{}{}{}}}", n(*x), n(*y), if *l != 0 { format!(",\"l\":{l}") } else { String::new() }, at.map_or(String::new(), |a| format!(",\"at\":{a}")), why.map_or(String::new(), |w| format!(",\"why\":\"{w}\""))),
        Event::Ret { flag, by: Some(b) } => format!("{{\"k\":\"ret\",\"flag\":{flag},\"by\":{b}}}"),
        Event::Ret { flag, by: None } => format!("{{\"k\":\"ret\",\"flag\":{flag}}}"),
        Event::Spawn { id, q } => format!("{{\"k\":\"spawn\",\"id\":{id}{}}}", if *q { ",\"q\":1" } else { "" }),
        Event::Golden { id, cr, test } => format!("{{\"k\":\"golden\",\"id\":{id}{}{}}}", cr.map_or(String::new(), |c| format!(",\"cr\":{c}")), if *test { ",\"test\":true" } else { "" }),
        Event::Boost { id, f } => format!("{{\"k\":\"boost\",\"id\":{id},\"f\":{f}}}"),
        Event::Feat { i, s, u } if *u != 0 => format!("{{\"k\":\"feat\",\"i\":{i},\"s\":{s},\"u\":{u}}}"),
        Event::Feat { i, s, .. } => format!("{{\"k\":\"feat\",\"i\":{i},\"s\":{s}}}"),
        Event::Bomb { f, x, y } => format!("{{\"k\":\"bomb\",\"f\":{f},\"x\":{},\"y\":{}}}", n(*x), n(*y)),
        Event::Portal { id, from, to, x, .. } if *x >= 0 => format!("{{\"k\":\"portal\",\"id\":{id},\"from\":{from},\"to\":{to},\"x\":{x}}}"),
        Event::Portal { id, from, to, .. } => format!("{{\"k\":\"portal\",\"id\":{id},\"from\":{from},\"to\":{to}}}"),
        Event::Pu { id, kind, rep } => pu_json(*id, *kind, rep),
        Event::PuEnd { id, kind } => format!("{{\"k\":\"puEnd\",\"id\":{id},\"kind\":\"{}\"}}", POWERUPS[*kind]),
        Event::Blast { id, x, y } => format!("{{\"k\":\"blast\",\"id\":{id},\"x\":{},\"y\":{}}}", n(*x), n(*y)),
        Event::Area { kind, id, x, y, hit } => area_json(kind, *id, *x, *y, hit),
        Event::Freeze { id, x, y } => format!("{{\"k\":\"freeze\",\"id\":{id},\"x\":{},\"y\":{}}}", n(*x), n(*y)),
        Event::Oil { id, x, y, until, tr, t } => oil_json(*id, *x, *y, *until, *tr, *t),
        Event::Sitter { id, x, y } => format!("{{\"k\":\"sitter\",\"id\":{id},\"x\":{},\"y\":{}}}", n(*x), n(*y)),
        Event::Hook { id, x, y } => format!("{{\"k\":\"hook\",\"id\":{id},\"x\":{},\"y\":{}}}", n(*x), n(*y)),
        Event::Horn { id, horn } => format!("{{\"k\":\"horn\",\"id\":{id},\"horn\":{}}}", Value::String(horn.clone())),
        Event::Spray { id, x, y, mark, tint } => format!("{{\"k\":\"spray\",\"id\":{id},\"x\":{},\"y\":{},\"mark\":{}{}}}", n(*x), n(*y), Value::String(mark.clone()), tint.as_ref().map_or(String::new(), |t| format!(",\"tint\":{}", Value::String(t.clone())))),
        Event::Emote { id, e } => format!("{{\"k\":\"emote\",\"id\":{id},\"e\":{}}}", Value::String(e.clone())),
        Event::Petted { id, by } => format!("{{\"k\":\"petted\",\"id\":{id},\"by\":{by}}}"),
        Event::Fetched { id, by, x, y } => format!("{{\"k\":\"fetched\",\"id\":{id},\"by\":{by},\"x\":{},\"y\":{}}}", n(*x), n(*y)),
        Event::EggToss { id, x, y, a, at } => format!("{{\"k\":\"eggToss\",\"id\":{id},\"x\":{},\"y\":{},\"a\":{},\"at\":{at}}}", n(*x), n(*y), n(*a)),
        Event::Fun { id, f, to } => format!("{{\"k\":\"fun\",\"id\":{id},\"f\":\"{f}\"{}}}", to.map_or(String::new(), |t| format!(",\"to\":{t}"))),
        Event::Switch { id, team, help: true } => format!("{{\"k\":\"switch\",\"id\":{id},\"team\":{team},\"help\":true}}"),
        Event::Switch { id, team, .. } => format!("{{\"k\":\"switch\",\"id\":{id},\"team\":{team}}}"),
        Event::Spare { id, from, x, y, pu } => format!("{{\"k\":\"spare\",\"id\":{id},\"from\":{from},\"x\":{},\"y\":{}{}}}", n(*x), n(*y), if pu.is_empty() { String::new() } else { format!(",\"pu\":{{{}}}", pu.iter().map(|(k, v)| format!("\"{}\":{v}", POWERUPS[*k])).collect::<Vec<_>>().join(",")) }),
        Event::SpareMiss { id } => format!("{{\"k\":\"spareMiss\",\"id\":{id}}}"),
        Event::Egg { how, id, by } => format!("{{\"k\":\"egg\",\"how\":\"{how}\",\"id\":{id}{}}}", by.map_or(String::new(), |b| format!(",\"by\":{b}"))),
        Event::Kick { id, x, y, bx, by, s } => format!("{{\"k\":\"kick\",\"id\":{id},\"x\":{},\"y\":{},\"bx\":{},\"by\":{},\"s\":{}}}", n(*x), n(*y), n(*bx), n(*by), n(*s)),
        Event::Gpu { id, what, x, y } => format!("{{\"k\":\"gpu\",\"id\":{id},\"what\":\"{what}\",\"x\":{},\"y\":{}}}", n(*x), n(*y)),
        Event::Mode { what, id, by, n } => format!("{{\"k\":\"mode\",\"what\":\"{what}\",\"id\":{id}{}{}}}", by.map_or(String::new(), |b| format!(",\"by\":{b}")), n.map_or(String::new(), |v| format!(",\"n\":{v}"))),
        Event::MineBomb { x, y } => format!("{{\"k\":\"bomb\",\"f\":-1,\"x\":{},\"y\":{}}}", n(*x), n(*y)),
        Event::Blink { id, x0, y0, x1, y1 } => format!("{{\"k\":\"blink\",\"id\":{id},\"x0\":{},\"y0\":{},\"x1\":{},\"y1\":{}}}", n(*x0), n(*y0), n(*x1), n(*y1)),
        Event::SwapPad { a, b, ax, ay, bx, by, pads } => format!("{{\"k\":\"swapPad\",\"a\":{a},\"b\":{b},\"ax\":{},\"ay\":{},\"bx\":{},\"by\":{},\"pads\":[{},{}]}}", n(*ax), n(*ay), n(*bx), n(*by), pads.0, pads.1),
        Event::Swapped { id, to, ax, ay, bx, by } => format!("{{\"k\":\"swapped\",\"id\":{id},\"to\":{to},\"ax\":{},\"ay\":{},\"bx\":{},\"by\":{}}}", n(*ax), n(*ay), n(*bx), n(*by)),
        Event::SwapMiss { id } => format!("{{\"k\":\"swapMiss\",\"id\":{id}}}"),
        Event::BbBlast { x, y, r, team } => format!("{{\"k\":\"bbBlast\",\"x\":{},\"y\":{},\"r\":{},\"team\":{team}}}", n(*x), n(*y), n(*r)),
        Event::Json(j) => j.clone(),
        Event::Unported(_) => return None,
    })
}
/// the pu event as the TypeScript room writes it (rep: the powerups it replaced, when any)
pub fn pu_json(id: u8, kind: usize, rep: &[usize]) -> String {
    if rep.is_empty() {
        format!("{{\"k\":\"pu\",\"id\":{id},\"kind\":\"{}\"}}", POWERUPS[kind])
    } else {
        let r: Vec<String> = rep.iter().map(|k| format!("\"{}\"", POWERUPS[*k])).collect();
        format!("{{\"k\":\"pu\",\"id\":{id},\"kind\":\"{}\",\"rep\":[{}]}}", POWERUPS[kind], r.join(","))
    }
}
/// an oiled tile's event
pub fn oil_json(id: u8, x: i64, y: i64, until: u32, tr: bool, t: u8) -> String {
    let mut o = format!("{{\"k\":\"oil\",\"id\":{id},\"x\":{x},\"y\":{y},\"until\":{until}");
    if tr {
        o.push_str(",\"tr\":1");
    }
    if t != 0 {
        o.push_str(&format!(",\"t\":{t}"));
    }
    o.push('}');
    o
}
/// a Shock's or Slow-mo's event
pub fn area_json(kind: &str, id: u8, x: f64, y: f64, hit: &[u8]) -> String {
    let h: Vec<String> = hit.iter().map(|v| v.to_string()).collect();
    format!("{{\"k\":\"{kind}\",\"id\":{id},\"x\":{},\"y\":{},\"hit\":[{}]}}", js_num(x), js_num(y), h.join(","))
}
/// a powerup's POWERUPS index
pub fn pu_index(k: &str) -> usize {
    pu_lookup(k).unwrap_or_else(|| panic!("powerup {k}"))
}
/// POWERUPS' position of a name, or None: a match the compiler turns into a switch on the name's length and a compare or
/// two, where the scan compared it with each name in turn (the rooms and the bots ask it every tick); the same answer as
/// the scan for every name (tests: pu_lookup_is_the_scan)
#[inline]
pub fn pu_lookup(k: &str) -> Option<usize> {
    match k {
        "grip" => Some(0),
        "blast" => Some(1),
        "hunter" => Some(2),
        "freeze" => Some(3),
        "invis" => Some(4),
        "shrink" => Some(5),
        "grow" => Some(6),
        "light" => Some(7),
        "dash" => Some(8),
        "magnet" => Some(9),
        "repel" => Some(10),
        "bouncy" => Some(11),
        "brake" => Some(12),
        "oil" => Some(13),
        "mine" => Some(14),
        "blink" => Some(15),
        "swap" => Some(16),
        "grapple" => Some(17),
        "shock" => Some(18),
        "sitter" => Some(19),
        "triple" => Some(20),
        "walljump" => Some(21),
        "glide" => Some(22),
        "pound" => Some(23),
        "jet" => Some(24),
        "slowmo" => Some(25),
        "heavy" => Some(26),
        "rocket" => Some(27),
        "spin" => Some(28),
        _ => None,
    }
}
/// pu_index at compile time, for tables of indexes (a name not in POWERUPS fails the build)
pub const fn pu_ix(k: &str) -> usize {
    let mut i = 0;
    while i < POWERUPS.len() {
        let (a, b) = (POWERUPS[i].as_bytes(), k.as_bytes());
        if a.len() == b.len() {
            let mut j = 0;
            while j < a.len() && a[j] == b[j] {
                j += 1;
            }
            if j == a.len() {
                return i;
            }
        }
        i += 1;
    }
    panic!("not a powerup")
}
/// room.ts circleTouchesCell: a circle reaching into the square cell (cx, cy)
pub fn circle_touches_cell(x: f64, y: f64, r: f64, cx: f64, cy: f64) -> bool {
    let nx = cx.max(x.min(cx + 1.0));
    let ny = cy.max(y.min(cy + 1.0));
    (x - nx) * (x - nx) + (y - ny) * (y - ny) < r * r
}
/// bot.ts BOT_NAMES
const BOT_NAMES: [&str; 48] = ["Pebble", "Marble", "Bobber", "Cosmo", "Dot", "Orbit", "Bounce", "Pip", "Nimbus", "Quark", "Comet", "Juniper", "Moxie", "Rolo", "Ziggy", "Tumble", "Sprocket", "Widget", "Biscuit", "Gizmo", "Acorn", "Bubbles", "Cricket", "Dumpling", "Ember", "Fizz", "Gumdrop", "Hopper", "Jellybean", "Kettle", "Lumen", "Meatball", "Noodle", "Olive", "Pretzel", "Ripple", "Scooter", "Tater", "Waffle", "Yoyo", "Zippy", "Button", "Clover", "Domino", "Echo", "Fidget", "Jinx", "Pogo"];
/// sitter.ts boxGap: how far a point is from a block centred at (x, y), 0 inside it
pub fn box_gap(x: f64, y: f64, px: f64, py: f64) -> f64 {
    let dx = 0f64.max((px - x).abs() - SITTER_HALF);
    let dy = 0f64.max((py - y).abs() - SITTER_HALF);
    js_hypot(dx, dy)
}
/// hazards.ts spikeTouch: a ball within a circle through the spike's tips
pub fn spike_touch(x: f64, y: f64, r: f64, sx: f64, sy: f64, outer: f64) -> bool {
    let (dx, dy) = (x - sx, y - sy);
    dx * dx + dy * dy < (r + outer) * (r + outer)
}
/// hazards.ts gateTouch: a ball (centre x, y, radius r less the inset) on gate tile tx, ty; a diagonal gate only on
/// its triangle
pub fn gate_touch(x: f64, y: f64, r: f64, tx: i32, ty: i32, diag: Option<char>, inset: f64) -> bool {
    let rr = r - inset;
    let (tx, ty) = (tx as f64, ty as f64);
    let nx = tx.max(x.min(tx + 1.0));
    let ny = ty.max(y.min(ty + 1.0));
    let (dx, dy) = (x - nx, y - ny);
    if dx * dx + dy * dy >= rr * rr {
        return false;
    }
    let tri: [(f64, f64); 3] = match diag {
        None => return true,
        Some('7') => [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0)],
        Some('9') => [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0)],
        Some('3') => [(1.0, 0.0), (1.0, 1.0), (0.0, 1.0)],
        Some('1') => [(0.0, 0.0), (1.0, 1.0), (0.0, 1.0)],
        Some(_) => return true,
    };
    let (px, py) = (x - tx, y - ty);
    let mut inside = true;
    for i in 0..3 {
        let ((ax, ay), (bx, by)) = (tri[i], tri[(i + 1) % 3]);
        let (ex, ey) = (bx - ax, by - ay);
        if ex * (py - ay) - ey * (px - ax) < 0.0 {
            inside = false;
        }
        let l2 = ex * ex + ey * ey;
        let k = 0f64.max(1f64.min(((px - ax) * ex + (py - ay) * ey) / l2));
        let (qx, qy) = (ax + ex * k - px, ay + ey * k - py);
        if qx * qx + qy * qy < rr * rr {
            return true;
        }
    }
    inside
}
/// hazards.ts firstTouch: where on the way from (x0, y0) to (x1, y1) a ball first touches (14 halvings)
pub fn first_touch(x0: f64, y0: f64, x1: f64, y1: f64, hit: impl Fn(f64, f64) -> bool) -> (f64, f64) {
    if hit(x0, y0) {
        return (x0, y0);
    }
    let (mut lo, mut hi) = (0.0f64, 1.0f64);
    for _ in 0..14 {
        let m = (lo + hi) / 2.0;
        if hit(x0 + (x1 - x0) * m, y0 + (y1 - y0) * m) {
            hi = m;
        } else {
            lo = m;
        }
    }
    let _ = lo;
    (x0 + (x1 - x0) * hi, y0 + (y1 - y0) * hi)
}

/// Math.round for a number at or above 0: halves up (not f64::round's floor(x + 0.5) slip at 0.49999999999999994)
pub fn js_round(v: f64) -> f64 {
    let f = v.floor();
    if v - f >= 0.5 { f + 1.0 } else { f }
}

/// A game's length in ticks from its settings' timeLimitMin (room.ts: timeLimitMin * 60 * TICK_RATE): the whole minutes
/// settings are whole minutes (custom.rs and grouplive.rs round them), so only the league's rooms ever take the second.
pub fn limit_ticks_of(v: &Value, whole: u32) -> u32 {
    match v.as_f64() {
        Some(m) if v.as_u64().is_none() && m > 0.0 && m <= 30.0 && (m * 3600.0).fract() == 0.0 => (m * 3600.0) as u32,
        _ => whole * 3600,
    }
}

/// V8's Math.hypot (builtins/math.tq): scaled by the largest, a compensated sum, then sqrt times the largest
pub fn js_hypot(a: f64, b: f64) -> f64 {
    let (x, y) = (a.abs(), b.abs());
    if a.is_nan() || b.is_nan() {
        return if x == f64::INFINITY || y == f64::INFINITY { f64::INFINITY } else { f64::NAN };
    }
    let max = x.max(y);
    if max == f64::INFINITY {
        return f64::INFINITY;
    }
    if max == 0.0 {
        return 0.0;
    }
    let (mut sum, mut comp) = (0.0f64, 0.0f64);
    for v in [x, y] {
        let n = v / max;
        let summand = n * n - comp;
        let pre = sum + summand;
        comp = (pre - sum) - summand;
        sum = pre;
    }
    sum.sqrt() * max
}

/// the word a room refuses its map with when this engine can't play it (custom.rs map_problem's "map engine")
pub const MAP_ENGINE: &str = "map engine";

/// The one gate every room passes (port M4 round 4; plan section 0 items 12 and 17: a map that needs a piece the floor
/// doesn't have is off, never a stop mid-game). The real build IS the checked build: it runs as a dry build (a floor
/// stop is counted, not raised: Floor::dry, so the page's module, where a panic aborts, gets the verdict too) and counts
/// the capsules and segments made on dynamic bodies (Floor::moving_walls); any of them, a stop, a panic in the build, or
/// the Builder mini-game (its Bolt welds sleeping sets: M6) refuses with MAP_ENGINE and the half-made room is dropped
/// before its first step. Nothing else changes: a room that passes is the room the unchecked build made. The box2d
/// compare build has every contact and passes every map.
#[cfg(floor_only)]
fn room_gate(map: Option<&Value>, make: impl FnOnce() -> Room) -> Result<Room, &'static str> {
    if map.map_or(false, |m| m["mode"].as_str() == Some("mini") && m["mini"].as_str() == Some("builder")) {
        return Err(MAP_ENGINE);
    }
    let before = crate::floor::moving_walls();
    let (built, stops) = crate::floor::dry_run(|| std::panic::catch_unwind(std::panic::AssertUnwindSafe(make)));
    match built {
        Ok(room) if stops == 0 && crate::floor::moving_walls() == before => Ok(room),
        Ok(room) => {
            drop(room);
            Err(MAP_ENGINE)
        }
        Err(_) => Err(MAP_ENGINE),
    }
}
#[cfg(not(floor_only))]
fn room_gate(_map: Option<&Value>, make: impl FnOnce() -> Room) -> Result<Room, &'static str> {
    Ok(make())
}

fn num(v: &Value, k: &str) -> f64 {
    v[k].as_f64().unwrap_or_else(|| panic!("no {k}"))
}

impl Room {
    /// a private game (Room.isPrivate)
    pub fn private(&self) -> bool {
        self.is_private
    }
    /// a room after the TypeScript room's setup (its world rebuilt by replaying that setup's physics calls; its players
    /// and map from the setup dump)
    pub fn from_setup(w: i32, js: &Value, remap: Option<&crate::setup::Remap>) -> Result<Room, &'static str> {
        room_gate(None, || Room::from_setup_unchecked(w, js, remap))
    }
    fn from_setup_unchecked(w: i32, js: &Value, remap: Option<&crate::setup::Remap>) -> Room {
        let mut sim = Sim::from_setup(w, js, remap);
        let bmap = |h: i32| remap.map(|m| m.bodies[&h]).unwrap_or(h);
        let smap = |h: i32| remap.map(|m| m.shapes[&h]).unwrap_or(h);
        let phys = &js["phys"];
        let damping = num(phys, "damping");
        let mut players = vec![];
        let mut ball_radius = 0.0;
        for p in js["players"].as_array().unwrap() {
            let h = bmap(p["body"].as_i64().unwrap() as i32);
            sim.bodies[h as usize].damping = damping;
            let mut ext = msgs::PlayerExt::default();
            ext.key = p["key"].as_str().map(String::from);
            ext.user_id = p["userId"].as_i64();
            ext.rec.stats_off = p["statsOff"].as_bool() == Some(true);
            ext.pet = p["pet"].as_str().filter(|x| *x != "none").map(String::from);
            // (a recording's account's ground tag as its looks gave it, marks.rs: missing, the free one)
            ext.mark = p["mark"].as_str().unwrap_or(crate::marks::FREE_MARK).to_string();
            ext.mark_tint = p["markTint"].as_str().map(String::from);
            ext.ratings = ratings_of(&p["ratings"]);
            // (chatGuard.ts setAccountFacts: when the account was made and its friends)
            ext.created = p["created"].as_f64();
            ext.friends = p["friends"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_i64()).collect());
            players.push(Player {
                id: p["id"].as_u64().unwrap() as u8,
                team: p["team"].as_u64().unwrap() as u8,
                h,
                born: h as i64,
                ext: ext.into(),
                alive: true,
                carrying: -1,
                shield_until: 0,
                keys: 0,
                pvx: 0.0,
                pvy: 0.0,
                ppx: 0.0,
                ppy: 0.0,
                portal_lock: -1,
                pu: [0; 29],
                pu_in: vec![],
                pad_in: vec![],
                action: false,
                pu_at: [0; 29],
                stun: 0,
                slow: 0,
                frozen: 0,
                iced: false,
                dash: 0,
                dash_cd: 0,
                oil: 0,
                oily: 0,
                sit: 0,
                grapple: 0,
                hook: None,
                ot_pops: 0,
                ot_juke_own: None,
                swap_safe: 0,
                gate_pass: 0,
                spike_pass: 0,
                respawn_at: 0,
                next_spawn: None,
                spawn_choice: None,
                spare: false,
                spawn_shown: false,
                shape: smap(p["shape"].as_i64().unwrap() as i32),
                cat: p["cat"].as_i64().unwrap() as i32,
                mask: p["mask"].as_i64().unwrap() as i32,
                group: p["group"].as_i64().unwrap() as i32,
                mass: num(p, "mass"),
                inertia: num(p, "inertia"),
                base_mass: num(p, "mass"),
                base_inertia: num(p, "inertia"),
                bot: p["bot"].as_str().map(|s| s.to_string()),
                name: p["name"].as_str().unwrap_or("").to_string(),
                joined: p["joined"].as_u64().unwrap_or(0) as u32,
                waiting: false,
                gj: Default::default(),
                pw: Default::default(),
                hz: Default::default(),
                tm: Default::default(),
            });
        }
        for s in sim.shapes.iter().flatten() {
            if s.kind == Kind::Ball {
                ball_radius = 0.0;
            }
        }
        for s in js["shapes"].as_array().unwrap() {
            if s["kind"].as_str() == Some("ball") {
                ball_radius = s["radius"].as_f64().unwrap();
            }
        }
        if ball_radius == 0.0 {
            ball_radius = num(phys, "ballRadius");
        }
        let mut flags = vec![];
        let mut spawns: [Vec<(f64, f64, f64)>; 5] = Default::default();
        let mut spawn_fi: [Vec<usize>; 5] = Default::default();
        let mut spawn_w: [Vec<f64>; 5] = Default::default();
        for (fi, f) in js["features"].as_array().unwrap().iter().enumerate() {
            if f["type"].as_str() == Some("spawn") {
                let spread = f["spread"].as_f64().unwrap_or_else(|| num(phys, "spawnSpread"));
                let team = f["team"].as_u64().unwrap() as usize;
                spawns[team].push((num(f, "cx"), num(f, "cy"), spread));
                spawn_fi[team].push(f["i"].as_u64().map_or(fi, |x| x as usize));
                spawn_w[team].push(f["weight"].as_f64().unwrap_or(1.0));
            }
        }
        let grid = js["map"]["tiles"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().chars().collect()).collect();
        let timing = &js["timing"];
        let ph = Phys {
            damping,
            angular_damping: num(phys, "angularDamping"),
            pop_radius: num(phys, "popRadius"),
            pop_impulse: num(phys, "popImpulse"),
            // (a base older than the sets: Classic's)
            pop_all: phys["popAll"].as_f64().map_or(true, |v| v != 0.0),
            boost_impulse: phys["boostImpulse"].as_f64().unwrap_or(17.5),
            ball_restitution: num(phys, "ballRestitution"),
            ball_friction: num(phys, "ballFriction"),
            wall_restitution: num(phys, "wallRestitution"),
            wall_friction: num(phys, "wallFriction"),
            boost_to: num(phys, "boostTo"),
            boost_radius: num(phys, "boostRadius"),
            super_boost: num(phys, "superBoost") != 0.0,
            max_speed: num(phys, "maxSpeed"),
            speed_tile_max: num(phys, "speedTileMax"),
            boost_cooldown: timing["boostCooldown"].as_u64().unwrap() as u32,
            // (the room reads these from PHYS, not its rules' phys: the same numbers on every rules set ported)
            bomb_radius: {
                // (sim.rs apply_input's ice spin-out turns by JavaScript's own cos and sin of this)
                assert!(num(phys, "iceSpinTurn") == 0.32, "the ice spin-out's turn isn't 0.32");
                num(phys, "bombRadius")
            },
            bomb_impulse: num(phys, "bombImpulse"),
            bomb_trigger: num(phys, "bombTrigger"),
            bomb_cooldown: timing["bombCooldown"].as_u64().unwrap() as u32,
            button_radius: num(phys, "buttonRadius"),
            gate_inset: num(phys, "gateInset"),
            portal_radius: num(phys, "portalRadius"),
            spike_outer: num(phys, "spikeOuter"),
            speed_tile_accel: num(phys, "speedTileAccel"),
            ball_radius: num(phys, "ballRadius"),
            portal_shove_radius: num(phys, "portalShoveRadius"),
            portal_shove_impulse: num(phys, "portalShoveImpulse"),
            portal_cooldown: timing["portalCooldown"].as_u64().unwrap() as u32,
            powerup_radius: num(phys, "powerupRadius"),
            powerup_respawn: timing["powerupRespawn"].as_u64().unwrap() as u32,
            powerup_first: timing["powerupFirstSpawn"].as_u64().unwrap() as u32,
            powerup_duration: timing["powerupDuration"].as_u64().unwrap() as u32,
            grip_accel: num(phys, "gripAccel"),
            grip_max_speed: num(phys, "gripMaxSpeed"),
            grip_speed_tile_accel: num(phys, "gripSpeedTileAccel"),
            blast_radius: num(phys, "blastRadius"),
            blast_impulse: num(phys, "blastImpulse"),
            gate_pass: if bombsave::off() { bombsave::OLD_PASS } else { timing["gatePass"].as_u64().unwrap_or(48) as u32 },
            ice_accel: num(phys, "iceAccel"),
            ice_damping: num(phys, "iceDamping"),
            mud_max: num(phys, "mudMax"),
            mud_damping: num(phys, "mudDamping"),
            ice_spin_speed: num(phys, "iceSpinSpeed"),
            ice_spin_grip: num(phys, "iceSpinGrip"),
            respawn_ticks: timing["respawnTicks"].as_u64().unwrap() as u32,
            spawn_warn: timing["spawnWarn"].as_u64().unwrap() as u32,
            thresh: num(js, "thresh"),
        };
        let (mw, mh) = (js["map"]["tiles"][0].as_str().unwrap().chars().count() as i32, js["map"]["tiles"].as_array().unwrap().len() as i32);
        let mut feats = vec![];
        let mut by_cell: Vec<Vec<usize>> = vec![vec![]; (mw * mh) as usize];
        for (i, f) in js["features"].as_array().unwrap().iter().enumerate() {
            let kind = match f["type"].as_str() {
                Some("flag") => FeatKind::Flag,
                Some("boost") => FeatKind::Boost,
                Some("spawn") => FeatKind::Spawn,
                Some("bomb") => FeatKind::Bomb,
                Some("button") => FeatKind::Button,
                Some("gate") => FeatKind::Gate,
                Some("portal") => FeatKind::Portal,
                // (a black hole is a spike that pulls too: holes.rs)
                Some("spike") => FeatKind::Spike,
                Some("whitehole") => FeatKind::Whitehole,
                Some("speed") => FeatKind::Speed,
                Some("endzone") => FeatKind::Endzone,
                Some("powerup") => FeatKind::Powerup,
                Some("rally") => FeatKind::Rally,
                Some("checkpoint") => FeatKind::Checkpoint,
                Some("door") => FeatKind::Door,
                Some("swappad") => FeatKind::Swappad,
                Some("exit") => FeatKind::Exit,
                Some("egg") => FeatKind::Egg,
                Some("bumper") => FeatKind::Bumper,
                Some("crumble") => FeatKind::Crumble,
                Some("bwall") => FeatKind::Bwall,
                Some("laser") => FeatKind::Laser,
                Some("trap") => FeatKind::Trap,
                Some("track") => FeatKind::Track,
                Some("spikesw") => FeatKind::Spikesw,
                Some("sblock") => FeatKind::Sblock,
                other => panic!("feature {other:?} isn't ported yet (PLAN.md step 2)"),
            };
            let (x, y) = (f["x"].as_i64().unwrap() as i32, f["y"].as_i64().unwrap() as i32);
            // (a free object's: in every cell round its point, freeobjs.rs)
            for k in crate::freeobjs::cells(f, x, y, mw, mh) {
                by_cell[k].push(i);
            }
            feats.push(Feat { kind, team: f["team"].as_u64().unwrap_or(0) as u8, cx: num(f, "cx"), cy: num(f, "cy"), s: 0, u: 0, rest: f["rest"].as_i64(), x, y, gate_default: 0, diag: None, targets: vec![], hold: 0, to: None, pair: None, exits: vec![], pick: vec![], rot: 0, shut_first: false, layer: f["layer"].as_u64().unwrap_or(0) as u8, to_layer: f["toLayer"].as_u64().unwrap_or(0) as u8, route: portalroute::code(&f["route"]) });
            let ft = feats.last_mut().unwrap();
            match kind {
                // (Room's feature states start on, s 1: every kind but orbs, gates and buttons, below)
                FeatKind::Boost | FeatKind::Bomb | FeatKind::Spawn | FeatKind::Flag | FeatKind::Spike | FeatKind::Speed | FeatKind::Endzone | FeatKind::Rally | FeatKind::Egg | FeatKind::Bumper | FeatKind::Checkpoint | FeatKind::Whitehole | FeatKind::Door | FeatKind::Exit => ft.s = 1,
                FeatKind::Swappad => {
                    ft.s = 1;
                    ft.pair = f["pair"].as_u64().map(|v| v as usize);
                }
                FeatKind::Bwall => {
                    ft.shut_first = f["shutFirst"].as_bool().unwrap_or(false);
                    ft.s = ft.shut_first as u32;
                }
                FeatKind::Gate => {
                    assert!(f["gatePressed"].as_str().unwrap_or("off") == "team", "only the gate tiles' presses (team) are ported");
                    ft.gate_default = match f["gateDefault"].as_str().unwrap_or("off") {
                        "off" => 0,
                        "all" => 1,
                        "red" => 2,
                        "blue" => 3,
                        o => panic!("gate {o}"),
                    };
                    ft.s = ft.gate_default;
                    ft.diag = f["diag"].as_str().and_then(|d| d.chars().next());
                }
                FeatKind::Powerup => {
                    // (a rotating orb's turn, purules.rs)
                    ft.rot = f["rot"].as_u64().unwrap_or(0) as u32;
                    ft.pick = f["pick"].as_array().map(|a| a.iter().map(|k| pu_index(k.as_str().unwrap())).collect()).unwrap_or_default();
                }
                FeatKind::Portal => {
                    // (a free portal's exact landing, toAt: freeobjs.rs; a portal off the ground or to another layer: layers.rs)
                    ft.s = 1;
                    let cell = |c: &serde_json::Value| (c[0].as_f64().unwrap(), c[1].as_f64().unwrap());
                    ft.to = if f["to"].is_null() { None } else { Some(cell(&f["to"])) };
                    ft.pair = f["pair"].as_u64().map(|v| v as usize);
                    if let Some(ex) = f["exits"].as_array() {
                        ft.exits = ex.iter().map(|e| Exit { to: cell(&e["to"]), w: num(e, "w"), pair: e["pair"].as_u64().map(|v| v as usize), to_layer: e["toLayer"].as_u64().unwrap_or(0) as u8 }).collect();
                    }
                }
                FeatKind::Button => {
                    ft.targets = f["targets"].as_array().map(|a| a.iter().map(|t| t.as_u64().unwrap() as usize).collect()).unwrap_or_default();
                    ft.hold = f["hold"].as_i64().unwrap_or(0);
                }
                _ => {}
            }
        }
        // Room.gateButtons: every button's targets, buttons in order (a bomb target is set off by the press instead)
        // (each target's place in the list by a map: a scan per target was quadratic, 6,144 gates on one button some
        // 19 million steps at the room's build; big-maps. The list and its order are as before)
        let mut gate_buttons: Vec<(usize, Vec<usize>)> = vec![];
        let mut gate_at: std::collections::HashMap<usize, usize> = std::collections::HashMap::new();
        for (bi, f) in feats.iter().enumerate() {
            if f.kind != FeatKind::Button {
                continue;
            }
            for &t in &f.targets {
                match gate_at.get(&t) {
                    Some(&k) => gate_buttons[k].1.push(bi),
                    None => {
                        gate_at.insert(t, gate_buttons.len());
                        gate_buttons.push((t, vec![bi]));
                    }
                }
            }
        }
        let nfeats = feats.len();
        for (i, f) in js["features"].as_array().unwrap().iter().enumerate() {
            if f["type"].as_str() == Some("flag") {
                flags.push(Flag { fi: f["i"].as_i64().unwrap_or(i as i64) as i32, team: f["team"].as_u64().unwrap() as u8, cx: num(f, "cx"), cy: num(f, "cy") });
            }
        }
        // the hazards pack (traps.rs), and its features' first state (trapFeatInit: a wired track that stops while held
        // starts running)
        let mut traps = traps::index(&js["map"], &js["features"], mw as i64);
        // (the movers' kinematic bodies, in the order made, at their poses for tick 0 as B3Body keeps them: doubles)
        traps.place_movers(&mut sim, js);
        for (fi, ft) in feats.iter_mut().enumerate() {
            if let Some(&(traps::HzKind::Track, k)) = traps.by_feat.get(&fi) {
                ft.s = (traps.tracks[k].wired && traps.tracks[k].stop) as u32;
            }
        }
        Room {
            sim,
            mars: vec![],
            people_gone: false,
            away_seen: js["tick"].as_u64().unwrap() as u32,
            tick: js["tick"].as_u64().unwrap() as u32,
            players,
            flags,
            feats,
            by_cell,
            w: mw,
            h: mh,
            carrier: vec![],
            score: [0, 0],
            events: vec![],
            accel: num(phys, "accel"),
            max_speed: num(phys, "maxSpeed"),
            damping,
            flag_radius: num(phys, "flagRadius"),
            ball_radius,
            grab_shield: js["timing"]["grabShield"].as_u64().unwrap_or(15) as u32,
            contacts: vec![],
            body: vec![],
            seed: js["seed"].as_u64().unwrap() as u32,
            spawns,
            spawn_fi,
            spawn_w,
            grid,
            phys: ph,
            touch_vel: Default::default(),
            tag_met: true,
            touch_pair: Default::default(),
            sit_window: vec![],
            dice_drawn: false,
            nf: js["map"]["mode"].as_str() == Some("nf"),
            score_in_own: js["map"]["scoreIn"].as_str() == Some("own"),
            flag_lock: 0,
            flag_reset: js["flagReset"].as_u64().unwrap_or(0) as u32 * 60,
            spawn_spread: num(phys, "spawnSpread"),
            pu_kinds: js["puKinds"].as_array().map(|a| a.iter().map(|k| pu_index(k.as_str().unwrap())).collect()).unwrap_or_default(),
            pu_roll_in: js["puRollIn"].as_bool().unwrap_or(true),
            pu_next: Default::default(),
            next: nextgame::Next::default(),
            out: vec![],
            closes: vec![],
            golden_odds: 0.0,
            golden_asks: vec![],
            now_ms: 0.0,
            update: Default::default(),
            skip_votes: vec![],
            guard: Default::default(),
            oil: Default::default(),
            drops: vec![],
            sitters: vec![],
            pz: Default::default(),
            tm: Default::default(),
            stomp: Default::default(),
            pr: Default::default(),
            tth: Default::default(),
            sit_n: 0,
            phase: PHASE_PLAYING,
            phase_ends: 0,
            end_hold_at: 0,
            end_still: false,
            time_limit_min: js["timeLimitMin"].as_u64().unwrap_or(600) as u32,
            time_limit_ticks: limit_ticks_of(&js["timeLimitMin"], js["timeLimitMin"].as_u64().unwrap_or(600) as u32),
            cap_limit: js["capLimit"].as_u64().unwrap_or(0) as u32,
            mercy: js["mercy"].as_u64().unwrap_or(0) as u32,
            custom: Default::default(),
            admin: adminset::AdminRoom { normal: (js["timeLimitMin"].as_u64().unwrap_or(600) as u32, js["capLimit"].as_u64().unwrap_or(0) as u32, js["mercy"].as_u64().unwrap_or(0) as u32), ..Default::default() },
            brain: None,
            map_def: js["map"].clone(),
            pads: Default::default(),
            launch: Default::default(),
            settings: js["settings"].clone(),
            is_private: js["isPrivate"].as_bool().unwrap_or(true),
            team_size: js["settings"]["teamSize"].as_u64().unwrap_or(4) as usize,
            private_bots: js["settings"]["bots"].as_bool().unwrap_or(false),
            last_step_events: 0,
            highlights: crate::highlights::Highlights::new(),
            potg_at: 0,
            end_tick: 0,
            potg_out: None,
            end_out: None,
            rec: Default::default(),
            ranked: ranked::Ranked::new(),
            rated_due: false,
            no_rated: false,
            brain_now: false,
            seats: Default::default(),
            brain_busy: js["brainBusy"].as_bool().unwrap_or(false),
            views: None,
            pd_full: false,
            pl_cache: Default::default(),
            view_hide: vec![],
            team_aim: Default::default(),
            carry: Default::default(),
            layers: None,
            no_thinking: false,
            kudos: Default::default(),
            vk: Default::default(),
            fun: Default::default(),
            staff: Default::default(),
            groups: Default::default(),
            // (the Duel line: the base's room queue, as trace-record.ts LINE=duel and the line's install write it, duel.rs;
            // the OFM line's the same way, ROTATION=ofm)
            duel: duel::DuelRoom { line: matches!(js["queue"].as_str(), Some("duel") | Some("ofm")), ofm: js["queue"].as_str() == Some("ofm"), ..Default::default() },
            bot_chat: None,
            voice_pl: String::new(),
            in_step: false,
            eggs: Default::default(),
            rally: Default::default(),
            infect: None,
            hang_petted: vec![],
            hang_went: vec![],
            hang_fetched: vec![],
            hang_fetch_pets: vec![],
            hang_nearby: None,
            hangout: false,
            hang_side: hangrooms::HANGOUT_TEAM_SIZE,
            place_owner: None,
            free_playing: false,
            hang_maps: None,
            sandbox: None,
            scenario: None,
            pred: None,
            trails: None,
            knock: None,
            mini: None,
            bumpers: Default::default(),
            belts: None,
            water: None,
            ct: None,
            pit: None,
            cannons: vec![],
            cannon_pre: vec![],
            holes: None,
            bwalls: vec![],
            doors: doors::Doors::default(),
            deadly: None,
            traps,
            hops: 0,
            #[cfg(all(feature = "space", floor_only))]
            hop_steps: 0,
            #[cfg(all(feature = "space", floor_only))]
            eng: None,
            race: None,
            goal: None,
            lives: Default::default(),
            spare_n: 0,
            party: Default::default(),
            script: None,
            hold: [0, 0],
            clutch_ends: 0,
            score34: [0, 0],
            last_teams: 2,
            caps: Default::default(),
            grav: None,
            pieces: None,
            runs: Default::default(),
            clears: Default::default(),
            group: Default::default(),
            playtest: None,
            cps: Default::default(),
            fo: crate::freeobjs::FreeObjs::of(&js["features"], &js["map"]),
            gate_buttons,
            pressed: vec![vec![]; nfeats],
            button_holds: Default::default(),
            hold_ghosts: vec![],
            press_since: Default::default(),
            gate_by: Default::default(),
        }
    }
}

/// an account's ratings by ranked queue ({ctf: 1520, nf: 1480}: host.ts setRatings, a ticket's or a recording's)
pub fn ratings_of(v: &Value) -> Vec<(String, f64)> {
    v.as_object().map_or(vec![], |m| m.iter().filter_map(|(k, r)| r.as_f64().map(|r| (k.clone(), r))).collect())
}
impl Room {
    /// perf-tick.ts's Math.random
    fn random(&mut self) -> f64 {
        self.seed = self.seed.wrapping_add(0x6d2b79f5);
        let mut t = self.seed;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }

    /// Room.stepTick for this map: keys (set by the caller, as the input queue gives them), the movement, the step,
    /// ball touches, the flags, the snapshot
    pub fn step(&mut self) {
        // (a test room's sub-steps still owed from the last tick (a late loop): done first, tickrate.rs)
        while crate::tickrate::owed(self).is_some() {
            self.step_sub();
        }
        // (paused, staff.rs pause_step: nothing moves and the tick holds; the last tick's events are gone, any since
        // wait for the step that plays)
        self.staff.held = self.staff.pause.is_some() && self.pause_step();
        if self.staff.held {
            let n = self.last_step_events.min(self.events.len());
            self.events.drain(..n);
            self.last_step_events = 0;
            self.views = None;
            self.view_hide.clear();
            self.pz.hidden.clear();
            return;
        }
        // (portal-route Player: slots settled before anything moves, so a team switch, a takeover or a carried slot since
        // the last step is in this tick's list and its trips (portalroute.rs route_slots; no Player portal: nothing))
        self.route_slots();
        self.in_step = true;
        let subs0 = self.custom.rate.as_ref().map(|r| r.subs);
        self.step_inner();
        // (a test room's tick that ran no sub-step (the game over's still field): its n input numbers are still due,
        // tickrate.rs no_sub_steps)
        if subs0.is_some() && self.custom.rate.as_ref().map(|r| r.subs) == subs0 {
            crate::tickrate::no_sub_steps(self);
        }
        self.in_step = false;
    }
    fn step_inner(&mut self) {
        let _sp = crate::sendprof::t(crate::sendprof::ST_PRE);
        self.tick += 1;
        // (the vote kick's timer: voteKick.ts arm, 30 s + 50 ms after it started)
        self.vk_timer();
        // (a sandbox's bot count line, its 1.2 s timer: sandbox.rs)
        self.sandbox_timers();
        self.views = None;
        self.view_hide.clear();
        // (the last tick's events go; any since, a join or a leave between ticks, stay in this tick's, first)
        let n = self.last_step_events.min(self.events.len());
        self.events.drain(..n);
        // (a scheduled site update: a new game that couldn't finish before it waits in warm-up, updatehold.rs)
        self.update_tick();
        // (spectators in line for an open spot, twice a second: seathold.rs)
        if !self.seats.join_queue.is_empty() && self.tick % 30 == 0 {
            self.fill_from_queue();
        }
        // (people sitting down from watching, waiting for a calm bot to take: joinplace.rs)
        self.join_wait_tick();
        // (Room.botsBack once a second: voted off, but a small game nobody joined for a minute)
        if self.tick % 60 == 0 {
            self.bots_back();
            // (dropped connections' held seats whose time is up: seathold.rs)
            self.hold_tick();
            // (a Hangout's map vote and its way back to its own map, hangrooms.rs)
            self.hang_second();
        }
        // (overtime's Juke Juice goes with the flag: its holder's own back, else none)
        for i in 0..self.players.len() {
            if self.players[i].ot_juke_own.is_some() && (self.players[i].carrying < 0 || !self.players[i].alive) {
                self.end_overtime_juke(i);
            }
        }
        // (Room.phaseTick's first lines: clutch time over once the clock isn't past the buzzer in play, clutch.rs)
        self.clutch_clear();
        // (Room.phaseTick) the countdown over: the first powerups come powerupFirstSpawn into play, not into the
        // countdown
        if self.phase == PHASE_COUNTDOWN && self.tick >= self.phase_ends {
            self.phase = PHASE_PLAYING;
            self.next.game_start = self.tick;
            self.duel.left = None;
            self.potg_at = 0;
            self.highlights.reset();
            // (a map switch that kept the score and clock, adminset.rs live_switch: the clock carries on, the orbs keep
            // their timers)
            let resume = self.admin.resume.take();
            self.phase_ends = self.tick + resume.map_or(self.time_limit_ticks, |r| r.0);
            if let Some((_, elapsed)) = resume {
                self.next.game_start = self.tick - elapsed;
            }
            let t = self.tick;
            for fi in 0..self.feats.len() {
                if resume.is_none() && self.feats[fi].kind == FeatKind::Powerup && self.feats[fi].s == 0 && self.feats[fi].u > t {
                    self.set_feat(fi, 0, t + self.phys.powerup_first);
                }
            }
            // (the mode's start: infect.rs)
            self.infect_start();
            self.trails_start();
            self.knock_start();
            self.mini_start();
            self.race_start();
            self.goal_start();
            self.hang_start();
        } else if self.duel_due() {
            // the duel's leaver didn't come back: they forfeit (duel.rs)
            self.end_game();
        } else if self.phase == PHASE_OVERTIME && self.tick % 60 == 0 && self.duel.left.is_none() && (self.team_count(1, true) == 0 || self.team_count(2, true) == 0) {
            // everyone on one side left during overtime: nobody can win it now
            self.end_game();
        } else if self.phase == PHASE_PLAYING && self.phase_ends > 0 && self.tick >= self.phase_ends {
            // the buzzer: a tie with someone on each side goes to overtime, else the game ends
            let both = self.players.iter().any(|p| p.team == 1) && self.players.iter().any(|p| p.team == 2);
            // (Eggball's added time: the second half's stops played first, eggadd.rs)
            if self.egg_add_buzzer() {
            }
            // (clutch time: the team one behind holding the flag or the egg plays on, clutch.rs)
            else if self.clutch_tick(both) {
            }
            // (a mode decides its own buzzer: infect.rs)
            else if self.infect_time_up() || self.trails_time_up() || self.knock_time_up() || self.mini_time_up() || self.race_time_up() || self.goal_time_up() {
            } else if self.hold_buzzer(both) {
                // (won by hold time: holdwin.rs)
            } else if self.score[0] == self.score[1] && both && rules::on(&self.settings["rules"], "overtime") {
                self.phase = PHASE_OVERTIME;
                self.phase_ends = 0;
                // (overtime's respawn grows with each pop: the otRespawn rule, on in every game tb-rooms plays)
                let secs = js_round(self.phys.respawn_ticks as f64 / 60.0);
                // (Eggball's answer rule says its own first words, eggot.rs)
                let head = self.egg_ot_start();
                // (a custom game's rules: no longer respawns in overtime, rules.rs; a ranked match's plain overtime,
                // rankedmatch.rs ot_rule: "Overtime. Next capture wins." alone)
                if self.ot_rule("otRespawn") {
                    self.system(&format!("{head} Respawn is {secs} s and grows {OT_RESPAWN_STEP} s each time you pop."), None);
                } else {
                    self.system(head, None);
                }
                for i in 0..self.players.len() {
                    self.players[i].ot_pops = 0;
                    self.overtime_juke(i);
                }
            } else {
                self.end_game();
            }
        } else if self.phase == PHASE_ENDED && !self.is_private && self.next.next_up.is_none() && self.next.options.len() > 1 && (if self.next.chill.on { self.tick >= self.next.chill.vote_closes } else { self.tick + nextgame::REVEAL_TICKS >= self.phase_ends }) && self.tick < self.phase_ends {
            // a public room's vote closes: what won shows for a moment before the next game counts down
            self.vote_close();
        } else if self.phase == PHASE_ENDED && self.tick >= self.phase_ends {
            if self.is_private && self.party_next() {
                // (a party not over: straight into its next round, party.rs)
            } else if self.is_private {
                if let Some(d) = self.take_admin_next().or_else(|| self.queue_take()).or_else(|| self.list_take()).filter(|d| Some(d.as_str()) != self.map_def["id"].as_str()) {
                    self.change_map(&d);
                }
                self.leave_end();
                self.phase = PHASE_WARMUP;
                self.phase_ends = 0;
                self.reset_game();
                // (the group's settings waiting for the next game: grouplive.rs)
                self.group_next_apply();
            } else {
                // (a public room's: the vote's map, a rematch or fresh teams, the countdown)
                self.next_game();
            }
        }
        // (Room.tetherTick: who is roped to whom this tick, tether.rs)
        self.tether_tick();
        // (abilities: the game's set this tick, abilities.rs syncAbilities)
        self.sync_abilities();
        // (Room.inputTick: the bot policy's cap first, botcaps.rs)
        self.bot_policy_tick();
        // (a spare ball: nobody drives it, spares.rs)
        for p in self.players.iter_mut().filter(|p| p.spare) {
            p.keys = 0;
        }
        // (the bots' keys: the brain's, a tick behind its state; none fresh: still, where the TypeScript room thinks)
        // (a roped bot near the end of its rope heads for its partner: tether.rs tetherBotKeys)
        let roped = self.tether_bot_spots();
        let side = self.grav.is_some();
        // (a sandbox's bots standing still or following someone: their keys are the room's, sandbox.rs; one following
        // thinks in its turn below, as room.ts inputTick has each bot think in the players' order)
        let own = self.sandbox_bot_keys();
        let follow = self.sandbox_follow();
        if let Some(link) = self.brain.as_mut().filter(|_| own.is_none()) {
            link.side_view = self.grav.is_some();
            let held = self.phase == PHASE_ENDED && self.tick >= self.end_hold_at;
            for p in self.players.iter_mut() {
                if p.bot.is_none() {
                    continue;
                }
                p.keys = if held { 0 } else { link.keys_for(p.id, self.tick, p.joined).unwrap_or(0) }; #[cfg(tb_test_acts)] test_room::drive(p, held);
                if !held {
                    if let Some(&(_, a, b)) = roped.iter().find(|r| r.0 == p.id) {
                        p.keys = tether::tether_bot_keys(p.keys, a, b, side);
                    }
                }
                // (abilities: the brain's keys carry the bot's ability keys, and its aim came with them: botBrainLink.ts
                // keysFor sets Player.aim)
                if !held {
                    if let Some(a) = link.aim_for(p.id, self.tick, p.joined) {
                        p.pw.aim = a;
                    } #[cfg(tb_test_acts)] test_room::drive_aim(p);
                    // (in a cannon a bot turns the barrel the way it's heading and fires after a charge, cannon.rs)
                    if p.pw.cn.can != 0 {
                        p.keys = cannon::cannon_bot_keys(p.keys, &p.pw.cn);
                    }
                }
            }
        }
        if let Some(own) = own {
            for p in self.players.iter_mut() {
                let Some(&(_, k)) = own.iter().find(|o| o.0 == p.id).filter(|_| p.bot.is_some()) else { continue };
                p.keys = k;
                if let Some(&(_, a, b)) = roped.iter().find(|r| r.0 == p.id) {
                    p.keys = tether::tether_bot_keys(p.keys, a, b, side);
                }
                if p.pw.cn.can != 0 {
                    p.keys = cannon::cannon_bot_keys(p.keys, &p.pw.cn);
                }
            }
        }
        self.count_tick();
        // (the game over and its finale run: the field holds still; Room.heldTick)
        if self.phase == PHASE_ENDED && self.tick >= self.end_hold_at {
            if !self.end_still {
                self.end_still = true;
                let mut order: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].h >= 0).collect();
                order.sort_by(|a, b| self.players[*b].born.cmp(&self.players[*a].born));
                for k in order {
                    let h = self.players[k].h;
                    self.sim.set_velocity(h, 0.0, 0.0);
                    self.sim.set_angular_velocity(h, 0.0);
                }
                // (Hockey's puck, the egg, then the mars balls, every dynamic body: older than any ball, so after them in
                // the body list)
                self.hockey_still();
                // (Dungeon's foes, dungeon.rs)
                self.dg_still();
                self.bb_still();
                self.egg_still();
                for m in self.mars.clone().iter().rev() {
                    self.sim.set_velocity(m.h, 0.0, 0.0);
                    self.sim.set_angular_velocity(m.h, 0.0);
                }
                self.rally_still();
                // (and the props: contraptions.rs)
                self.ct_still();
                // (and the ball pit's balls, dynamic bodies too: pit.rs; they rolled on, rust-minimaps)
                if let Some(pw) = self.pit.as_ref() {
                    for h in pw.balls.clone() {
                        self.sim.set_velocity(h, 0.0, 0.0);
                        self.sim.set_angular_velocity(h, 0.0);
                    }
                }
                // (each ball with a body: one benched off the field keeps its keys)
                for p in self.players.iter_mut().filter(|p| p.h >= 0) {
                    p.pvx = 0.0;
                    p.pvy = 0.0;
                    p.keys = 0;
                }
            }
            self.contacts.clear();
            self.timers();
            self.snapshot();
            // (the leave status the game's end asked for, end_game: the field holds still from its first tick)
            if std::mem::take(&mut self.rated_due) && !self.no_rated {
                self.send_rated();
            }
            return;
        }
        // (the balls' inputs, the world's step and the air: step_move, which the page's predictor runs too, predict.rs)
        drop(_sp);
        // (a test room at n sub-steps a tick: the first sub-step now, the others at the loop's sub-step wakes, the rest
        // of the tick after the last: tickrate.rs)
        if self.sim.sub_n > 1 {
            let mid = self.step_move_pre(follow, &roped, side);
            self.sim.step();
            crate::tickrate::first_done(self, mid);
            return;
        }
        self.step_move(follow, &roped, side);
        self.step_tail();
    }
    /// The tick's rules once the balls have moved (step_move, or a test room's last sub-step, tickrate.rs): pads, the
    /// touches, tiles, buttons, the modes' afters, timers, then the snapshot
    pub(crate) fn step_tail(&mut self) {
        // (BoostKeeper.afterAir: boost pads taken this tick, boost.rs)
        let _sp = crate::sendprof::t(crate::sendprof::ST_POST);
        self.boost_pads();
        // (ItemKeeper.afterAir: item pads taken this tick, items.rs)
        self.items_pads();
        // (TiltKeeper.afterAir: tilt switches pressed this tick, the floor's tilt for the next step, tiltsw.rs)
        self.tilt_sw_after_air();
        // a grab shield running out while an enemy is still touching counts as a touch now
        let _st = crate::sendprof::t(crate::sendprof::ST_TOUCH);
        for i in 0..self.players.len() {
            let p = &self.players[i];
            // (and a swap's safe time running out, moves.rs: swapSafe === t)
            if !((p.shield_until == self.tick && p.carrying >= 0) || p.swap_safe == self.tick) || !p.alive {
                continue;
            }
            let id = p.id;
            for o in self.sim.touching_balls(p.shape) {
                self.contacts.push((id, o));
            }
        }
        // (portal-sit-2's window run out on two still touching counts as a touch now; over early: portalsit.rs)
        self.sit_window_tick();
        // (a ball that changed layer meets whoever it already overlaps on its new one: layers.rs)
        self.floor_touches();
        let cs: Vec<(u8, u8)> = self.contacts.drain(..).collect();
        if std::env::var("DEBUG_TOUCH").is_ok() && !cs.is_empty() {
            warn_line!("tick {} touches {:?}", self.tick, cs);
        }
        for (a, b) in cs {
            // (a block for a carrier, before the touch can pop anyone: statTrack.ts)
            // (only balls at about the same height meet, air.rs)
            let meet = match (self.idx(a), self.idx(b)) { (Some(ia), Some(ib)) => self.balls_meet(ia, ib), _ => true };
            if (self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) && meet {
                self.st_contact(a, b);
            }
            self.touch(a, b);
        }
        // tiles: what each ball's cells hold, cell by cell (Room.tileRules)
        for p in self.pressed.iter_mut() {
            p.clear();
        }
        for i in 0..self.players.len() {
            if self.players[i].alive {
                self.tile_rules(i);
            }
        }
        // (Room.sittersPress: a block on a button holds it down for its dropper's team)
        if !self.sitters.is_empty() {
            for fi in 0..self.feats.len() {
                if self.feats[fi].kind != FeatKind::Button {
                    continue;
                }
                for k in 0..self.sitters.len() {
                    let s = &self.sitters[k];
                    // (a block on its own layer's buttons: layers.rs)
                    if s.l != self.feats[fi].layer || box_gap(s.x, s.y, self.feats[fi].cx, self.feats[fi].cy) > self.phys.button_radius {
                        continue;
                    }
                    // (a block whose dropper left or changed team presses like a crate on Node: not ported, and never in a
                    // public game, where Sitter isn't given; here it presses nothing, rather than end the process)
                    let Some(by) = self.players.iter().position(|p| p.id == s.id && p.team == s.team) else { continue };
                    if !self.pressed[fi].contains(&by) {
                        self.pressed[fi].push(by);
                    }
                }
            }
        }
        if !self.gate_buttons.is_empty() || self.feats.iter().any(|f| f.kind == FeatKind::Button) {
            self.update_switches();
        }
        // (the match stats: button support for a carrier, a handed-over neutral flag's run)
        if self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME {
            self.st_support_tick();
        }
        drop(_st);
        let _st = crate::sendprof::t(crate::sendprof::ST_MODES);
        // (the hazards: floors crumble underfoot and what falls through pops, traps.rs)
        self.traps_tick();
        // (Rally's goals, rally.rs; then Eggball's catches, goals and clocks: egg.rs)
        self.rally_goal();
        self.egg_after_step();
        // (the mode's rules after the step: infect.rs)
        self.infect_after_step();
        self.trails_after_step();
        self.knock_after_step();
        self.mini_after_step();
        /* (the bot brain's view of a game's bodies as this afterStep left them: brainx.rs) */
        self.brain_after_step();
        self.race_after_step();
        self.goal_after_step();
        // (a game of lives that's over, lives.rs)
        self.lives_tick();
        self.timers();
        // (Room.guardTick, shuffleTick: the team rules, teammech.rs)
        self.guard_tick();
        self.shuffle_tick();
        // (Room.hookSync: hooks that caught this tick and still hold, everyone told: powers.rs)
        self.hook_sync();
        // (showboats: the clocks on the room's own positions, records.rs)
        self.sb_tick();
        // (timed runs: started, checked, sampled, runs.rs)
        self.runs_tick();
        // (the map's script, last, so it hears the whole tick's events: scriptroom.rs)
        self.script_tick();
        drop(_st);
        drop(_sp);
        let _sp = crate::sendprof::t(crate::sendprof::ST_SNAP);
        self.snapshot();
        drop(_sp);
        // (each person's ranked verdict when it changed, with the scoreboard: ranked.rs)
        if std::mem::take(&mut self.rated_due) && !self.no_rated {
            self.send_rated();
        }
    }
    /// The part of a tick that moves the balls: each ball's input (room.ts step's input loop), the world's befores,
    /// its step and afters, the power ticks and the air (physics.ts stepWorld and stepAir). step_inner runs it between
    /// the tick's head (the clock, the phase, the bots' keys) and its touches; the page's predictor (predict.rs) runs it
    /// alone.
    pub(crate) fn step_move(&mut self, follow: Option<Option<usize>>, roped: &[(u8, (f64, f64), (f64, f64))], side: bool) {
        // (the Jump 3D rule as it plays this tick, read once before the inputs; every ball's leftover from a way out of
        // the air the room took since: j3_begin)
        #[cfg(all(feature = "space", floor_only))]
        self.j3_begin();
        let mid = self.step_move_pre(follow, roped, side);
        #[cfg(all(feature = "space", floor_only))]
        if self.space_tick() {
            self.step_move_post(mid);
            return;
        }
        self.sim.step();
        self.step_move_post(mid);
    }
    /// the Jump 3D rule (a private game's `jump3d` 1; off by default), or TB_JUMP3D=1 for a measuring run (every game
    /// with the rule on: invariant 1 on recorded games)
    #[cfg(all(feature = "space", floor_only))]
    fn jump3d_on(&self) -> bool {
        static FORCE: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
        *FORCE.get_or_init(|| std::env::var("TB_JUMP3D").as_deref() == Ok("1"))
            || (self.is_private && self.settings["rules"]["jump3d"].as_f64() == Some(1.0) && !crate::expgate::onespace(self))
    }
    /// a jump the 3D engine takes instead of today's hop: the Jump 3D rule on, on a flat Jump map (not terrain, ramps
    /// or an arena with a ceiling: M7). True: noted for this tick's engine step (start_hop not called)
    #[cfg(all(feature = "space", floor_only))]
    pub(crate) fn j3_ask(&mut self, i: usize) -> bool {
        // (a measuring run names each jump request: invariant 1 holds on games with none)
        if std::env::var_os("TB_J3_ASKS").is_some() {
            eprintln!("jump3d: ask tick {} player {i} engine {}", self.tick, self.j3_jumps());
        }
        let h = self.players[i].h;
        if !self.j3_air(i) && !self.j3_jumps() {
            return false;
        }
        // (a takeoff from the floor: the floor step of this tick moves it with the air's drag, as today's hop's
        // start_hop sets it before the step (finding w29 A, the takeoff tick); the floor drag comes back at its landing)
        if !self.j3_air(i) {
            let (ad, ang) = (self.j3_air_damping(), self.ball_ang_damping(h));
            unsafe { crate::tb2::tb_body_set_damping(h, ad as f32, ang as f32) };
            self.sim.bodies[h as usize].damping = ad;
        }
        let e = self.eng.as_mut().unwrap();
        if !e.asked.contains(&h) {
            e.asked.push(h);
        }
        true
    }
    /// the drag of a ball in the air, horizontal: today's hop's (air.ts airDamping, the Ground's), the floor's law for a
    /// ball off the floor; the floor's own where the map has no air (no hop to follow)
    /// the engine as the room makes it (TRIAL all3d: its ground drag the floor's)
    #[cfg(all(feature = "space", floor_only))]
    pub(crate) fn j3_engine(&self) -> crate::engine::Engine {
        let mut e = crate::engine::Engine::new_with(self.grid.clone(), self.j3_air_damping() as f32, crate::expgate::onespace(self));
        e.roll_damping = self.phys.damping as f32;
        e.spin_damping = self.phys.angular_damping as f32;
        e.set_classic(self.classic_walls());
        e
    }
    #[cfg(all(feature = "space", floor_only))]
    pub(crate) fn j3_air_damping(&self) -> f64 {
        self.sim.ground.as_ref().map_or(self.phys.damping, |g| g.air_damping)
    }
    /// a floor ball whose engine takeoff was asked this tick: up before the floor's movers, as today's hop's ball is
    /// (traps.rs movers_before; finding w29 B)
    #[cfg(all(feature = "space", floor_only))]
    pub(crate) fn j3_takeoff(&self, i: usize) -> bool {
        let h = self.players[i].h;
        h >= 0 && !self.j3_air(i) && self.j3_jumps() && self.eng.as_ref().is_some_and(|e| e.asked.contains(&h))
    }
    #[cfg(not(all(feature = "space", floor_only)))]
    pub(crate) fn j3_takeoff(&self, _i: usize) -> bool {
        false
    }
    #[cfg(all(feature = "space", floor_only))]
    pub(crate) fn j3_jumps(&self) -> bool {
        self.eng.as_ref().is_some_and(|e| e.rule) && self.sim.ground.as_ref().is_some_and(|g| !g.real() && !g.shell)
    }
    #[cfg(not(all(feature = "space", floor_only)))]
    pub(crate) fn j3_touches(&mut self) {}
    /// touches across the heights: a ball in the
    /// air on the 3D engine and any other live ball whose centres are nearer than two radii in 3D (a floor ball's centre
    /// one radius over the floor) touch: one touch a pair a tick, pairs in handle order, only while air tags are on
    /// (air.rs, the airTags rule); a ball passing over with its bottom above the other's top gives none
    #[cfg(all(feature = "space", floor_only))]
    pub(crate) fn j3_touches(&mut self) {
        let Some(e) = self.eng.as_ref() else { return };
        if e.air.is_empty() || !(e.all3d || self.sim.ground.as_ref().is_some_and(|g| g.tags)) {
            return;
        }
        let r = crate::space::BALL_RADIUS;
        let mut balls: Vec<(i32, u8, f32, f32, f32, bool)> = vec![];
        for p in self.players.iter().filter(|p| p.alive && p.h >= 0) {
            let (x, y, z, up) = match e.air_state(p.h) {
                Some(s) => (s[0], s[1], s[5], true),
                None => {
                    let b = self.sim.body(p.h);
                    (b.px as f32, b.py as f32, r, false)
                }
            };
            balls.push((p.h, p.id, x, y, z, up));
        }
        balls.sort_unstable_by_key(|b| b.0);
        // (no ground: every ball is the engine's, touching or not each tick; a pair counts as its touch begins, as the
        // floor's begin events count it, not each tick it stays touching)
        let once = e.all3d && self.sim.ground.is_none();
        let mut met: Vec<(u8, u8)> = vec![];
        for a in 0..balls.len() {
            for b in a + 1..balls.len() {
                let (p, q) = (balls[a], balls[b]);
                if !(p.5 || q.5) {
                    continue;
                }
                let (dx, dy, dz) = (p.2 - q.2, p.3 - q.3, p.4 - q.4);
                // (TRIAL all3d: the Space keeps touching balls about two radii apart; a touch reads within 0.05 of it)
                let rr = 2.0 * r + if e.all3d { 0.05 } else { 0.0 };
                if dx * dx + dy * dy + dz * dz >= rr * rr {
                    continue;
                }
                let (id, o) = (p.1.min(q.1), p.1.max(q.1));
                if once {
                    met.push((id, o));
                    if e.met3d.contains(&(id, o)) {
                        continue;
                    }
                }
                if !self.contacts.iter().any(|&(a, b)| (a == id && b == o) || (a == o && b == id)) {
                    self.contacts.push((id, o));
                }
            }
        }
        if once {
            self.eng.as_mut().unwrap().met3d = met;
        }
    }
    #[cfg(not(all(feature = "space", floor_only)))]
    pub(crate) fn j3_ask(&mut self, _i: usize) -> bool {
        false
    }
    #[cfg(not(all(feature = "space", floor_only)))]
    pub(crate) fn j3_jumps(&self) -> bool {
        false
    }
    /// the Jump 3D engine is built (the rule has been on in this room on this map)
    pub(crate) fn j3_live(&self) -> bool {
        #[cfg(all(feature = "space", floor_only))]
        return self.eng.is_some();
        #[cfg(not(all(feature = "space", floor_only)))]
        false
    }
    /// a ball in today's hop flight (not the engine's), or a pair of hop balls met last tick: today's flight still has
    /// work (jump_after_step)
    pub(crate) fn j3_hops_left(&self) -> bool {
        let g = self.sim.ground.as_ref().unwrap();
        !g.met.is_empty() || (0..self.players.len()).any(|i| self.players[i].alive && self.players[i].h >= 0 && g.air_of(self.players[i].h).z > 0.0 && !self.j3_air(i))
    }
    #[cfg(not(all(feature = "space", floor_only)))]
    pub(crate) fn j3_air(&self, _i: usize) -> bool {
        false
    }
    #[cfg(all(feature = "space", floor_only))]
    pub(crate) fn j3_aj_block(&self, inc: &[usize], airs: &[Option<(f64, f64)>]) -> Option<Vec<u8>> {
        let e = self.eng.as_ref().filter(|e| e.rule)?;
        let fly = |i: usize| { let h = self.players[i].h; if h >= 0 { e.airborne(h) } else { None } };
        if !inc.iter().any(|&i| fly(i).is_some()) {
            return None;
        }
        Some(inc.iter().zip(airs).filter(|(&i, a)| a.is_some() && fly(i).is_some_and(|f| f.air_jumps_used >= 1)).map(|(&i, _)| self.players[i].id).collect())
    }
    /// tests: what the snapshot's air jumps block tells the page of player `i` (decodeSnapshot's `aj`)
    #[cfg(test)]
    pub(crate) fn j3_aj_told(&self, i: usize) -> Option<u8> {
        let inc: Vec<usize> = (0..self.players.len()).filter(|&k| self.in_snapshot(k)).collect();
        let airs: Vec<Option<(f64, f64)>> = inc.iter().map(|&k| (self.players[k].alive && self.flying(k)).then_some((0.0, 0.0))).collect();
        let b = self.j3_aj_block(&inc, &airs)?;
        (inc.contains(&i) && self.players[i].alive && self.flying(i)).then(|| b.contains(&self.players[i].id) as u8)
    }
    #[cfg(not(all(feature = "space", floor_only)))]
    pub(crate) fn j3_aj_block(&self, _inc: &[usize], _airs: &[Option<(f64, f64)>]) -> Option<Vec<u8>> {
        None
    }
    /// the ball is in the air on the 3D engine
    #[cfg(all(feature = "space", floor_only))]
    pub(crate) fn j3_air(&self, i: usize) -> bool {
        let h = self.players[i].h;
        h >= 0 && self.eng.as_ref().is_some_and(|e| e.airborne(h).is_some())
    }
    /// the world's step through the engine (plan 2.3's order) once the rule has been on; false: the plain step. The
    /// room's jump requests are not wired to it yet (jump.rs still hops): with nobody in the air the floor's bits are
    /// the plain step's (invariant 1)
    #[cfg(all(feature = "space", floor_only))]
    fn space_tick(&mut self) -> bool {
        if self.eng.is_none() {
            return false;
        }
        // (a ball the inputs popped or removed: j3_sweep)
        self.j3_sweep();
        // (a Rapier 3D room: every ball the room has placed on the floor (a respawn; on the page also one a rewind gave
        // back to the floor) is in the world before the step, as a join puts it: Room::j3_place)
        if self.eng.as_ref().is_some_and(|e| e.all3d) {
            let hs: Vec<i32> = self.players.iter().filter(|p| p.alive).map(|p| p.h).collect();
            for h in hs {
                self.j3_place(h);
            }
        }
        let mut e = self.eng.take().unwrap();
        // (TRIAL canonical world: each ball's slot is its player's id)
        if e.all3d {
            e.ids = self.players.iter().filter(|p| p.h >= 0).map(|p| (p.h, p.id)).collect();
        }
        // (one more jump in the air: the doubleJump rule, on by default, rules.rs)
        e.double_jump = !self.is_private || rules::on(&self.settings["rules"], "doubleJump");
        // (the keys' wish for a ball in the air: the velocity the floor's key code set on its cache (sim::Body::air3d),
        // less the Space's own: the floor's top speed and acceleration, air control 100 percent; its jump asked in
        // step_move_pre, fresh when not asked last tick)
        let ins: Vec<crate::engine::BallIn> = self
            .players
            .iter()
            .filter(|p| p.alive && p.h >= 0)
            .map(|p| {
                let jump = e.asked.contains(&p.h);
                let (dvx, dvy) = match e.air_state(p.h) {
                    Some(s) => {
                        let b = self.sim.body(p.h);
                        (b.vx as f32 - s[2], b.vy as f32 - s[3])
                    }
                    None => (0.0, 0.0),
                };
                let hop = e.airborne(p.h).is_none() && self.sim.ground.as_ref().is_some_and(|g| g.air_of(p.h).z > 0.0);
                crate::engine::BallIn { h: p.h, jump, fresh: jump && !e.held.contains(&p.h), dvx, dvy, hop }
            })
            .collect();
        e.held = std::mem::take(&mut e.asked);
        e.tick(&ins, || self.sim.step());
        // (what the room reads of a ball in the air: its place and speed in the body cache every reader uses, its
        // height in the air state today's hop keeps (flying, the snapshot's air block, the page's draw))
        for a in &e.air {
            let s = e.air_state(a.h).unwrap();
            let b = &mut self.sim.bodies[a.h as usize];
            (b.px, b.py, b.vx, b.vy, b.w, b.air3d) = (s[0] as f64, s[1] as f64, s[2] as f64, s[3] as f64, s[4] as f64, true);
            if let Some(g) = self.sim.ground.as_mut() {
                // (z is the bottom's height; a ball under the floor's level (an edge fall) reads a hair over 0 to stay
                // in the air for the rules: the wire's height is not signed today)
                let z = ((s[5] - crate::space::BALL_RADIUS) as f64).max(1e-6);
                g.air.insert(a.h, air::Air { z, vz: s[6] as f64, up: true, sf: 0 });
            }
        }
        let (lands, fell) = (e.lands.clone(), e.fell.clone());
        if std::env::var_os("TB_J3_ASKS").is_some() {
            for l in &e.leaves {
                eprintln!("jump3d: leave tick {} ball {} why {:?} at ({:.3}, {:.3})", self.tick, l.h, l.why, l.x, l.y);
            }
            for h in &fell {
                eprintln!("jump3d: fell tick {} ball {h}", self.tick);
            }
        }
        self.eng = Some(e);
        for h in lands {
            let r = crate::engine::read(h);
            let b = &mut self.sim.bodies[h as usize];
            (b.px, b.py, b.vx, b.vy, b.w, b.air3d) = (r[0] as f64, r[1] as f64, r[3] as f64, r[4] as f64, r[5] as f64, false);
            // (the floor's drag back, as Room::land gives today's hop's ball)
            unsafe { crate::tb2::tb_body_set_damping(h, self.phys.damping as f32, self.ball_ang_damping(h) as f32) };
            self.sim.bodies[h as usize].damping = self.phys.damping;
            self.air_land(h);
        }
        for h in fell {
            if let Some(i) = self.players.iter().position(|p| p.h == h && p.alive) {
                // (a mode with its own ring-out (Knockout, Sumo, the Knockout mini-game) scores it as that: knock.rs)
                if !self.kit_ring_out(i) {
                    self.pop(i, None, "spike", None);
                }
            }
        }
        true
    }
    #[cfg(all(feature = "space", floor_only))]
    pub(crate) fn j3_make(&mut self) {
        if self.eng.is_none() && (crate::engine::all3d() || crate::expgate::onespace(self)) {
            self.eng = Some(Box::new(self.j3_engine()));
            let hs: Vec<i32> = self.players.iter().map(|p| p.h).collect();
            for h in hs {
                self.j3_place(h);
            }
        }
    }
    #[cfg(not(all(feature = "space", floor_only)))]
    pub(crate) fn j3_make(&mut self) {}
    #[cfg(all(feature = "space", floor_only))]
    pub(crate) fn j3_place(&mut self, h: i32) {
        if h < 0 || h as usize >= self.sim.bodies.len() || !self.sim.bodies[h as usize].active || !self.players.iter().any(|p| p.h == h) {
            return;
        }
        let Some(e) = self.eng.as_mut() else { return };
        if !e.all3d {
            return;
        }
        e.ids = self.players.iter().filter(|p| p.h >= 0).map(|p| (p.h, p.id)).collect();
        if e.place_now(h) {
            self.sim.bodies[h as usize].air3d = true;
        }
    }
    #[cfg(not(all(feature = "space", floor_only)))]
    pub(crate) fn j3_place(&mut self, _h: i32) {}
    #[cfg(all(feature = "space", floor_only))]
    pub(crate) fn j3_begin(&mut self) {
        let on = self.jump3d_on();
        if self.eng.is_none() {
            if !on && !crate::engine::all3d() && !crate::expgate::onespace(self) {
                return;
            }
            self.eng = Some(Box::new(self.j3_engine()));
            // (a measuring run says the engine took over, once a room)
            if std::env::var("TB_JUMP3D").as_deref() == Ok("1") {
                eprintln!("jump3d: engine on at tick {}", self.tick);
            }
        }
        self.eng.as_mut().unwrap().rule_now(on);
        self.j3_sweep();
    }
    #[cfg(all(feature = "space", floor_only))]
    pub(crate) fn j3_release(&mut self, h: i32) {
        if h < 0 || h as usize >= self.sim.bodies.len() {
            return;
        }
        let active = self.sim.bodies[h as usize].active;
        let was = self.eng.as_mut().is_some_and(|e| e.release(h, active));
        if was {
            if active {
                let r = crate::engine::read(h);
                let b = &mut self.sim.bodies[h as usize];
                (b.px, b.py, b.vx, b.vy, b.w) = (r[0] as f64, r[1] as f64, r[3] as f64, r[4] as f64, r[5] as f64);
            }
            self.air_land(h);
        }
        self.sim.bodies[h as usize].air3d = false;
    }
    #[cfg(not(all(feature = "space", floor_only)))]
    pub(crate) fn j3_release(&mut self, _h: i32) {}
    /// the catch-all for every way out of the air the room takes without j3_release (a mode that sets a ball not alive
    /// or destroys its body itself): kept true both ways, a ball is in the engine's air exactly when its floor body
    /// is marked air3d (the room marks it each tick it flies; a new body at a reused handle starts unmarked). A flight
    /// whose mark is gone lost its floor body: dropped, the floor untouched; one whose ball is not alive is released
    #[cfg(all(feature = "space", floor_only))]
    fn j3_sweep(&mut self) {
        self.j3_moved();
        let Some(e) = self.eng.as_ref() else { return };
        let mut gone = vec![];
        let mut dead = vec![];
        for a in &e.air {
            let marked = self.sim.bodies.get(a.h as usize).is_some_and(|b| b.air3d);
            if !marked {
                gone.push(a.h);
            } else if !self.players.iter().any(|p| p.h == a.h && p.alive) {
                dead.push(a.h);
            }
        }
        let stray: Vec<i32> = self.players.iter().filter(|p| p.h >= 0 && self.sim.bodies.get(p.h as usize).is_some_and(|b| b.air3d) && e.airborne(p.h).is_none()).map(|p| p.h).collect();
        if gone.is_empty() && dead.is_empty() && stray.is_empty() {
            return;
        }
        for h in gone {
            self.eng.as_mut().unwrap().forget(h);
        }
        for h in dead.into_iter().chain(stray) {
            self.j3_release(h);
        }
    }
    /// a ball in the engine's air the room moved (Sim::set_transform, the one path: Sim::moved3d) leaves the air where
    /// the room put it: released to the floor, then its floor body takes the place, angle, speed and spin the room
    /// last gave it (as the rule-off control's floor body has them), on the floor (a teleport by a rule keeps no
    /// height). The page's own correction of a flight is taken before this (predict_j3.rs j3_fix)
    #[cfg(all(feature = "space", floor_only))]
    pub(crate) fn j3_moved(&mut self) {
        if self.sim.moved3d.is_empty() {
            return;
        }
        for h in std::mem::take(&mut self.sim.moved3d) {
            let Some(b) = self.sim.bodies.get(h as usize) else { continue };
            if !b.air3d || !self.eng.as_ref().is_some_and(|e| e.airborne(h).is_some()) {
                continue;
            }
            let (x, y, a, vx, vy, w, active) = (b.px, b.py, b.angle, b.vx, b.vy, b.w, b.active);
            self.j3_release(h);
            let b = &mut self.sim.bodies[h as usize];
            (b.px, b.py, b.angle, b.vx, b.vy, b.w) = (x, y, a, vx, vy, w);
            if active {
                unsafe {
                    crate::tb2::tb_body_set_transform(h, x as f32, y as f32, a as f32);
                    crate::tb2::tb_body_set_velocity(h, vx as f32, vy as f32);
                    crate::tb2::tb_body_set_angular_velocity(h, w as f32);
                }
            }
        }
    }
    /// step_move up to the world's step: the inputs and the world's befores; what the afters need back
    pub(crate) fn step_move_pre(&mut self, follow: Option<Option<usize>>, roped: &[(u8, (f64, f64), (f64, f64))], side: bool) -> crate::tickrate::MoveMid {
        let _sp = crate::sendprof::t(crate::sendprof::ST_INPUTS);
        // (Boost in this game, boost.rs: BoostKeeper.on, once before the inputs)
        let boost_now = self.boost_on();
        // (each ball's floor for the inputs' sticky walls: layers.rs)
        self.floors_sync();
        for i in 0..self.players.len() {
            if let Some(t) = follow.filter(|_| self.players[i].bot.is_some()) {
                let mut k = self.follow_keys(i, t);
                if let Some(&(_, a, b)) = roped.iter().find(|r| r.0 == self.players[i].id) {
                    k = tether::tether_bot_keys(k, a, b, side);
                }
                if self.players[i].pw.cn.can != 0 {
                    k = cannon::cannon_bot_keys(k, &self.players[i].pw.cn);
                }
                self.players[i].keys = k;
            }
            let p = &self.players[i];
            if !p.alive {
                continue;
            }
            let (h, keys) = (p.h, p.keys);
            // (the page's predictor: the power is the page's as it gives it, predict.rs; none of the powerups' own
            // bookkeeping runs: Space's order, a powerup's end, the power from the powerups)
            if self.pred.is_none() {
                // (Room.spaceTurn: Brakes let go of go to the back of Space's order, powers.rs)
                self.space_turn(i);
                let p = &self.players[i];
                // (Room.powerTick: a Dash with no charges left ends; none held, no charges)
                if p.pu[PU_DASH] > self.tick && p.dash == 0 {
                    self.players[i].pu[PU_DASH] = 0;
                    self.events.push(Event::PuEnd { id: self.players[i].id, kind: PU_DASH });
                } else if p.pu[PU_DASH] <= self.tick {
                    self.players[i].dash = 0;
                }
                let p = &self.players[i];
                // (a Grapple ends once its last hook has let go; ended, any hook out lets go)
                if p.pu[PU_GRAPPLE] > self.tick && p.grapple == 0 && p.hook.is_none() {
                    self.players[i].pu[PU_GRAPPLE] = 0;
                    self.events.push(Event::PuEnd { id: self.players[i].id, kind: PU_GRAPPLE });
                }
                let p = &self.players[i];
                if p.pu[PU_GRAPPLE] <= self.tick && (p.grapple > 0 || p.hook.is_some()) {
                    self.players[i].grapple = 0;
                    self.players[i].hook = None;
                }
                let p = &self.players[i];
                if p.pu[PU_SITTER] > self.tick && p.sit == 0 {
                    self.players[i].pu[PU_SITTER] = 0;
                    self.events.push(Event::PuEnd { id: self.players[i].id, kind: PU_SITTER });
                } else if p.pu[PU_SITTER] <= self.tick {
                    self.players[i].sit = 0;
                }
                let p = &self.players[i];
                if p.pu[PU_OIL] > self.tick && p.oil == 0 {
                    self.players[i].pu[PU_OIL] = 0;
                    self.events.push(Event::PuEnd { id: self.players[i].id, kind: PU_OIL });
                } else if p.pu[PU_OIL] <= self.tick {
                    self.players[i].oil = 0;
                }
                // (a Blink with no charges left ends, moves.rs; then the ball's power from its powerups, its fixture to match:
                // powers.rs)
                self.blink_tick(i);
                // (the gravity powerups held, Jet Burst's charges: gravity.rs; on any map, as room.ts powerTick: a sandbox gives
                // them on a top-down map too, where they do nothing but show)
                self.grav_power_tick(i);
                self.power_tick(i);
            }
            // (Rally: Space held charges the kick while the ball could kick: kick.ts chargeStep, rally.rs)
            if self.rally.puck.is_some() {
                let ok = !self.in_cannon(i) && !(self.players[i].frozen > 0) && self.act(i) == 0 && self.phase != PHASE_COUNTDOWN && !self.flying(i);
                self.rally_charge_step(i, keys, ok);
            }
            let p = &self.players[i];
            if p.frozen > 0 {
                // (frozen solid: nothing the keys do counts, Space included; the action key is still noted)
                let (px, py, vx, vy) = { let b = self.sim.body(h); (b.px, b.py, b.vx, b.vy) };
                let pl = &mut self.players[i];
                pl.ppx = px;
                pl.ppy = py;
                pl.pvx = vx;
                pl.pvy = vy;
                pl.action = keys & 16 != 0;
                // (a gravity map: applyInput's frozen return, where the input gets that far: gravity.rs)
                let id = self.players[i].id;
                if self.grav.is_some() && self.phase != PHASE_COUNTDOWN && !self.egg_frozen() && !self.egg_pinned(id) && !self.trails_hold(i) && !self.knock_hold(i) && !self.mini_hold(i) && !self.flying(i) {
                    self.grav_frozen(i, keys);
                }
                // (ItemKeeper.step: the Item key's turn, frozen solid too, items.rs)
                self.items_step(i);
                // (Boost: room.ts runs boostStep for a frozen ball too, where the input gets that far: the meter is
                // spent, the step holds the ball still, boost.rs)
                if boost_now && self.phase != PHASE_COUNTDOWN && !self.egg_frozen() && !self.egg_pinned(id) && !self.trails_hold(i) && !self.mini_hold(i) {
                    let air = self.flying(i);
                    self.boost_input(i, keys, air);
                }
                // (in an arena with a ceiling, off the floor: shellKeys notes the keys and does nothing more, shell.rs)
                if self.sim.shell.is_some() && self.phase != PHASE_COUNTDOWN && !self.egg_frozen() && !self.egg_pinned(id) && !self.trails_hold(i) && !self.mini_hold(i) && self.flying(i) {
                    let scale = self.boost_scale(i);
                    let keep = boostball::bb_boost_free(&self.map_def, self.tick) || self.boost_inf();
                    self.shell_keys(i, keys, boost_now, scale, keep);
                }
                continue;
            }
            // (Space, a fresh press: sets a bomb off early when a bomb is the Space powerup picked up first, or a
            // Slow-mo)
            let act = self.act(i);
            let fresh = keys & 16 != 0 && !p.action;
            if self.pred.is_some() {
                // (the page's predictor: the room's own Space acts, bombs, Mines, Slow-mo, Sitters, Swap and Rally's
                // kick, are the page's guesses there, predict.rs)
            } else if self.in_cannon(i) {
                // (in a cannon the action key charges the shot instead, cannon.rs)
            } else if fresh && self.has_bomb(i) && (act == 1 || act == 9) {
                self.blast(i);
            } else if fresh && act == moves::ACT_MINE && self.phase != PHASE_COUNTDOWN {
                // (a Mine dropped where the ball is, moves.rs)
                self.drop_mine(i);
            } else if fresh && act == 12 && self.players[i].pu[PU_SLOWMO] > self.tick {
                self.slow_mo(i);
            } else if fresh && act == 10 && !self.flying(i) {
                self.drop_sitter(i);
            } else if fresh && act == moves::ACT_SWAP && self.phase != PHASE_COUNTDOWN && !self.flying(i) {
                // (Swap: places traded with the nearest enemy in sight, moves.rs)
                self.try_swap(i);
            } else if !self.flying(i) && self.rally_kick_wanted(i, keys, act) {
                // (Rally: Space beside the big ball kicks it, rally.rs)
                self.rally_kick(i, 0);
            } else if let Some(chg) = self.rally_charged(i) {
                // (Rally: Space held long enough, the ball in reach: the charged kick)
                self.rally_kick(i, chg);
            }
            // (ItemKeeper.step: the Item key's turn before the input, items.rs)
            self.items_step(i);
            let (vx, vy) = (self.sim.body(h).vx, self.sim.body(h).vy);
            let (px, py) = (self.sim.body(h).px, self.sim.body(h).py);
            self.players[i].ppx = px;
            self.players[i].ppy = py;
            self.players[i].pvx = vx;
            self.players[i].pvy = vy;
            // (everyone waits at their spawn until the countdown ends)
            if self.phase == PHASE_COUNTDOWN {
                self.sim.set_velocity(h, 0.0, 0.0);
                continue;
            }
            // (Eggball's pause after a goal and its huddle: nobody steers, balls roll on: egg.rs)
            if self.egg_frozen() {
                continue;
            }
            // (Frisbee: the disc's holder can't move, egg.rs)
            if self.egg_pinned(self.players[i].id) {
                self.sim.set_velocity(h, 0.0, 0.0);
                continue;
            }
            // (Light trails: a ball holding still before go and between rounds, trails.rs)
            if self.trails_hold(i) || self.knock_hold(i) || self.mini_hold(i) {
                self.sim.set_velocity(h, 0.0, 0.0);
                continue;
            }
            // (no steering in the air, air.rs: the keys aren't read, Space included; with Jump on the action key is still
            // noted, physics.ts airKeys)
            let jump = self.jump_on();
            // (in the air on the 3D engine the keys steer as on the floor: air control 100 percent, engine/)
            if self.flying(i) && !self.j3_air(i) {
                // (an arena with a ceiling: off the floor you ride the walls, push off and fly, shell.rs)
                if self.sim.shell.is_some() {
                    let scale = self.boost_scale(i);
                    let keep = boostball::bb_boost_free(&self.map_def, self.tick) || self.boost_inf();
                    self.shell_keys(i, keys, boost_now, scale, keep);
                    continue;
                }
                if jump {
                    self.players[i].action = keys & 16 != 0;
                    self.players[i].pw.jump_key = keys & 128 != 0;
                }
                // (Boost that never runs out thrusts in the air too, boost.rs)
                if boost_now {
                    self.boost_input(i, keys, true);
                }
                continue;
            }
            // (Jump: asked before the keys are applied, started after, jump.rs; hopWanted notes the Jump key)
            if jump {
                self.players[i].pw.jump_key = keys & 128 != 0;
            }
            let hop = jump && self.hop_wanted(i, keys);
            // (a ball coasting, Bowling past the foul line: its keys don't steer, mini8.rs)
            let keys = if self.bowl_coast(i) { keys & !(1 | 2 | 4 | 8 | 256) } else { keys };
            // (your team's tiles speed you up, unless you're carrying a flag: Room.onSpeedTile)
            // (Juke Juice: its own acceleration and top speed, and on a team tile its own team-tile acceleration)
            let grip = self.players[i].pu[PU_GRIP] > self.tick;
            let (mut accel, mut max) = if grip { (self.phys.grip_accel, self.phys.grip_max_speed) } else { (self.accel, self.max_speed) };
            if self.players[i].carrying < 0 && self.on_team_tile(px, py, self.players[i].team, self.floor_of(i)) {
                accel = accel.max(if grip { self.phys.grip_speed_tile_accel } else { self.phys.speed_tile_accel });
                max = max.max(self.phys.speed_tile_max);
            }
            // (paralyzed by a Shock: the keys do nothing and the ball glides as on ice)
            let stunned = self.players[i].stun > 0;
            // (in a cannon: the keys aim and the action key charges and fires, instead of moving: cannon.rs)
            if self.in_cannon(i) && self.cannon_input(i, keys, stunned) {
                // (applyInput returns there, and room.ts still runs Boost, the mode's last word and a hop asked for on
                // the ball in the cannon, as the Node room does: Boost that never runs out pushes it off the barrel's
                // middle until the next tick's hold)
                if boost_now {
                    self.boost_input(i, keys, false);
                }
                self.trails_drive(i, keys);
                if hop && !self.j3_ask(i) {
                    self.start_hop(i);
                }
                continue;
            }
            // (applyInput: a fresh press of Space with a Dash bursts the ball the way it's pressing, else the way it's
            // rolling)
            if fresh && !stunned && act == 2 && self.players[i].dash > 0 && self.players[i].dash_cd == 0 {
                self.dash(i, keys);
            }
            // (Blink: a fresh press warps the ball the same way, moves.rs; before the oil and sand under it are read,
            // where it is now, as applyInput's oiled(body) and sandHere(body))
            if fresh && !stunned && act == moves::ACT_BLINK && self.players[i].pw.blink > 0 && self.players[i].dash_cd == 0 {
                self.blink(i, keys);
            }
            let (qx, qy) = { let b = self.sim.body(h); (b.px, b.py) };
            // (a gravity map: its own acceleration and top speed, Juke Juice's a share more, gravity.rs)
            if let Some(g) = self.grav.as_ref() {
                accel = g.accel * if grip { 1.4 } else { 1.0 };
                max = g.max * if grip { 1.1 } else { 1.0 };
            }
            // (a gravity map: its own drag, none for Nimble or Box movement, gravity.rs)
            let bx = self.boxy_now();
            let mut damping = self.grav.as_ref().map_or(self.damping, |g| g.base_damping_box(bx));
            // (oil under the ball: ice, unless its own team laid it; read with the last step's tick)
            // (an ice tile under the ball, physics.ts floorAt, is ice too)
            // (on the ball's own layer: layers.rs)
            let tile = if py >= 0.0 && px >= 0.0 { self.grid_on(self.floor_of(i)).get(py as usize).and_then(|r| r.get(px as usize)).copied() } else { None };
            let ice_tile = tile == Some('i');
            // (mud, 'u': a floor of its own, so the other team's oil isn't ice on it)
            let mud = !stunned && tile == Some('u');
            // (water, water.rs: its floor isn't ice under the other team's oil either, physics.ts floorAt)
            // (on the ball's own layer, as its tile: layers.rs)
            let water_floor = !ice_tile && !mud && (tile == Some(water::WATER_TILE) || self.water_depth_on(px, py, self.floor_of(i)).is_some());
            let ice = stunned || ice_tile || (!mud && !water_floor && !self.oil.is_empty() && self.wet_at(self.cell_of(qx, qy), false, Some(self.players[i].team), self.tick - 1));
            // (water, then sand, '§': slower and draggier by their depth, anything faster bleeding off: water.rs,
            // belts.rs; they come before the floor's own ice or mud, water first)
            // (a gravity map: water and sand by how wet and sunk the ball is, gwet.rs)
            let gw = if self.grav.is_some() { Some(self.grav_wet_tune(i, max, accel, damping)) } else { None };
            let wet = if gw.is_some() { None } else { self.water_depth_on(qx, qy, self.floor_of(i)) };
            let sand = if wet.is_some() || gw.is_some() { None } else { self.sand_at(qx, qy, self.floor_of(i)) };
            let mut surge = 0.0;
            if let Some(Some((m, a, d))) = gw {
                max = m;
                accel = a;
                damping = d;
            } else if let Some(k) = wet {
                let (wmax, waccel, wdamp, wsurge) = self.water.as_ref().unwrap().phys;
                max *= f64::max(0.2, 1.0 - (1.0 - wmax) * k);
                accel *= f64::max(0.2, 1.0 - (1.0 - waccel) * k);
                let rising = self.players[i].gj.jump.rising;
                damping = if rising { self.damping } else { self.damping + (wdamp - self.damping) * k };
                surge = if rising { 0.0 } else { f64::min(1.0, wsurge * 1.0 * k * sim::DT) };
            } else if let Some(k) = sand {
                let (smax, saccel, sdamp, ssurge) = self.belts.as_ref().unwrap().sand_phys;
                max *= f64::max(0.2, 1.0 - (1.0 - smax) * k);
                accel *= f64::max(0.2, 1.0 - (1.0 - saccel) * k);
                let rising = self.players[i].gj.jump.rising;
                damping = if rising { self.damping } else { self.damping + (sdamp - self.damping) * k };
                surge = if rising { 0.0 } else { f64::min(1.0, ssurge * k * 1.0 * sim::DT) };
            } else if ice {
                accel *= self.phys.ice_accel;
                damping = self.phys.ice_damping;
            } else if mud {
                max *= self.phys.mud_max;
                damping = self.phys.mud_damping;
            }
            // (slowed by an enemy's Slow-mo: a lower top speed and acceleration, speed over it bleeding off)
            // (Eggball: the holder's and a thrower's top speed, egg.rs)
            if let Some(scale) = self.egg_speed_scale(self.players[i].id).or_else(|| self.infect_speed_scale(i)).or_else(|| self.mini_speed_scale(i)) {
                max *= scale;
            }
            let slowed = self.players[i].slow > 0;
            // (Oil: a fresh press drops a slick where the ball is, laid by the step; a charge spent)
            if fresh && !stunned && act == 7 && self.players[i].oil > 0 {
                let (id, team) = (self.players[i].id, self.players[i].team);
                self.drops.push((px, py, id, team));
                self.players[i].oil -= 1;
            }
            if fresh && !stunned && act == 8 {
                self.grapple_press(i, keys);
            }
            // (the Heavy powerup: heavy while Space is held, powers.rs; then Feather's and Heavy's acceleration, then the
            // slowing)
            // (abilities.ts abilityInput: the ability keys, Heavy, abilities.rs)
            let ab_keys = if self.pz.ab.is_some() || self.players[i].pw.ab.is_some() { self.ability_input(i, if stunned { 0 } else { keys }, stunned) } else if stunned { 0 } else { keys };
            self.heavy_press(i, keys, act, stunned);
            // (Rocket and Spin dash: Space held thrusts, or spins up and launches on release, spinrocket.rs)
            let ab_keys = self.sr_input(i, ab_keys, keys, act, stunned, ice);
            // (heavy on a gravity map: it falls faster too, ABIL.heavy.fall more of gravity: gravity.rs)
            if self.grav.is_some() && self.players[i].pw.hv_on {
                self.grav_heavy_fall(i);
            }
            accel = self.power_accel(i, accel);
            if slowed {
                max *= POWER_SLOW_MAX;
                accel *= POWER_SLOW_ACCEL;
            }
            let k = ab_keys;
            // (Brakes: Space held slows the ball hard)
            let brake = act == powers::ACT_BRAKE && keys & 16 != 0 && !stunned;
            let rad = self.radius_of(i);
            if self.grav.is_some() {
                // (Jet Burst: a fresh Space with a charge and no rest, gravity.rs)
                let jet = fresh && !stunned && act == 11 && self.players[i].gj.jet > 0 && self.players[i].dash_cd == 0;
                // (a plain floor's surface: no ice, mud, oil, water or sand here, gravfeel.rs)
                let plain = !ice && !mud && wet.is_none() && sand.is_none() && !matches!(gw, Some(Some(_)));
                self.grav_input(i, k, accel, max, damping, slowed, jet, brake, plain);
                self.sr_spin(i);
                self.trails_drive(i, keys);
                self.players[i].action = keys & 16 != 0;
                continue;
            }
            // (magnet walls on a top-down map pull too, on the ground: gpieces.rs magnet_dv)
            if self.pieces.is_some() && self.floor_of(i) == 0 {
                let dx = (if k & 8 != 0 { 1.0 } else { 0.0 }) - (if k & 4 != 0 { 1.0 } else { 0.0 });
                let dy = (if k & 2 != 0 { 1.0 } else { 0.0 }) - (if k & 1 != 0 { 1.0 } else { 0.0 });
                self.sim.mag_dv = self.magnet_dv(i, dx, dy, 0.0);
            }
            // (the ice spin-out on any ice floor, a paralyzed ball's glide too: physics.ts floor === 'ice', so a sticky
            // wall's pull on a stunned ball can spin it out)
let ang = self.ball_ang_damping(h);
            let bleed = if slowed { POWER_SLOW_BLEED * sim::DT } else { 0.0 };
            let spin = if ice { Some((self.phys.ice_spin_speed, self.phys.ice_spin_grip)) } else { None };
            sim::apply_input(&mut self.sim, h, k, accel, max, damping, ang, bleed, spin, surge, brake, rad);
            // (a test room's later sub-steps move this ball again on its newest keys: tickrate.rs)
            if self.sim.sub_n > 1 {
                crate::tickrate::note_input(self, crate::tickrate::SubIn { i, h, k, keys, accel, max, damping, ang, bleed, ice: spin, surge, brake, rad });
            }
            self.sr_spin(i);
            // (Boost: the Boost key spends the meter, after the input, boost.rs)
            if boost_now {
                self.boost_input(i, keys, false);
            }
            // (the mode's last word on the velocity: Light trails keeps it moving, trails.rs)
            self.trails_drive(i, keys);
            self.players[i].action = keys & 16 != 0;
            if hop && !self.j3_ask(i) {
                self.start_hop(i);
            }
        }
        // (Eggball's throws: egg.rs; the mode's, Dodgeball's: dodge.rs)
        drop(_sp);
        let _sp = crate::sendprof::t(crate::sendprof::ST_BEFORE);
        self.egg_before_step();
        self.dodge_before_step();
        self.dg_before_step();
        // (Sitter blocks whose time is up go, before the step; the page's predictor's are solid until their tick, as
        // sitter.ts sittersTick: predict.rs)
        if self.pred.is_some() {
            self.pred_sitters_tick();
        } else if self.sitters.iter().any(|s| s.die <= self.tick) {
            let t = self.tick;
            let keep: Vec<Sitter> = self.sitters.iter().filter(|s| s.die > t).cloned().collect();
            self.set_sitters(keep);
        }
        // (a timed door shutting on a ball pops it, then the doors' bodies follow the clock: doors.rs)
        if !self.doors.feats.is_empty() && self.pred.is_none() {
            self.doors_shut();
        }
        self.set_doors();
        // (button walls follow their states: physics.ts setButtonWalls, bwalls.rs)
        if !self.bwalls.is_empty() {
            self.set_button_walls();
        }
        // (physics.ts iceBefore: a frozen ball very heavy for the step and held; a thawed one its own mass again. In
        // the world's body list: the newest body first)
        let mut order: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].h >= 0).collect();
        order.sort_by(|a, b| self.players[*b].born.cmp(&self.players[*a].born));
        let mut held: Vec<(i32, f64, f64, f64)> = vec![];
        for &k in &order {
            let p = &self.players[k];
            let h = p.h;
            if p.frozen > 0 && p.alive {
                if p.mass != ICE_MASS {
                    let r = self.radius_of(k);
                    // (a box's rotation is fixed: no inertia, boxy.rs)
                    let inertia = if self.sim.boxes.contains(&h) { 0.0 } else { 0.5 * ICE_MASS * r * r };
                    unsafe { crate::tb2::tb_body_set_mass(h, ICE_MASS as f32, 0.0, 0.0, inertia as f32) };
                    let pl = &mut self.players[k];
                    pl.mass = ICE_MASS;
                    pl.inertia = inertia;
                    pl.iced = true;
                }
                self.sim.set_velocity(h, 0.0, 0.0);
                self.sim.set_angular_velocity(h, 0.0);
                let b = self.sim.body(h);
                held.push((h, b.px, b.py, b.angle));
            } else if p.iced {
                self.reset_mass(k);
            }
        }
        self.lay_oil();
        // (physics.ts pushes and bands: the belts and the elastic bands, then the frozen still again: belts.rs)
        self.belts_before_step(&held);
        // (Magnet and Repel, powers.rs)
        self.fields(&order);
        // (physics.ts tiltPush: Tilt maze's floor, mini4.rs)
        self.tilt_push();
        // (and a Tilt switch's or Tilt item's tilt, tiltPushWay: tiltsw.rs)
        self.tilt_sw_push();
        // (physics.ts piecesBefore: springs and fans, gpieces.rs)
        self.springs_fans_before(&held);
        // (physics.ts slingNow: team slings due this tick, teammech.rs; then ropes, the tethers', tether.rs)
        self.slings_now();
        self.tether_ropes();
        // (physics.ts hookRopes: each hook out lets go at its time or when the ball is well past the rope, else pulls;
        // a frozen ball hangs on without being pulled)
        if self.players.iter().any(|p| p.hook.is_some()) {
            let t = self.tick;
            // (the world's body list: the newest ball first, as a crate's rope moves the crate too)
            let mut order: Vec<usize> = (0..self.players.len()).collect();
            if self.ct.is_some() {
                order.sort_by(|a, b| self.players[*b].born.cmp(&self.players[*a].born));
            }
            for k in order {
                let Some((hx, hy, len, end)) = self.players[k].hook else { continue };
                if !self.players[k].alive {
                    continue;
                }
                // (a hook on a crate: its rope's far end is that point of the crate now, contraptions.rs)
                if let Some((ci, lx, ly)) = self.ct_hook_of(k) {
                    self.ct_rope(k, ci, lx, ly);
                    continue;
                }
                let h = self.players[k].h;
                let (qx, qy) = (self.sim.body(h).px, self.sim.body(h).py);
                let d = js_hypot(hx - qx, hy - qy);
                // (a ball in a cannon lets go too, cannon.rs)
                if t >= end || self.players[k].pw.cn.can != 0 || d > len + GRAPPLE_BREAK_PAST {
                    self.players[k].hook = None;
                    continue;
                }
                // (physics.ts canMove: a ball in the air, off a ramp or a hop, isn't pulled either)
                if self.players[k].frozen == 0 && !self.airborne(k) {
                    self.hook_pull(k, hx, hy, len);
                }
            }
        }
        // (abilities.ts abilityRopes: a popped ball's ability state back to rest, abilities.rs)
        self.ability_ropes(&order);
        // (iceStill: fields and ropes may have pushed a frozen ball since: still nothing)
        for &(h, _, _, _) in &held {
            self.sim.set_velocity(h, 0.0, 0.0);
            self.sim.set_angular_velocity(h, 0.0);
        }
        // (a multi-layer map: each ball's floor to the pre-solve, stairsBefore: layers.rs; before groundBefore as in
        // physics.ts, so a ball leaving a ramp's edge as it crosses a stair still climbs it)
        self.layers_before_step();
        // (ramps: rolling on them, and leaving the ground over a crest or a high edge, air.rs)
        // (trapsBefore: a gravity map's crumbling floor solid while it stands, traps.rs)
        self.traps_before();
        // (ctBefore: glass panes grow back, contraptions.rs)
        self.ct_before();
        // (pitBefore: a gravity pit parts round the balls diving or swimming through it, pit.rs)
        self.pit_before();
        self.ground_before();
        // (mini games' collisions, ballrules.rs: physics.ts setBallPass)
        self.set_ball_pass();
        // (physics.ts setBallShape: the game's ball shape for the world, boxy.rs)
        self.set_ball_shape();
        // (Boostball's Ram pops, rules.ts bbDemo, on by default: the pre-solve looks for rams, boostball.rs)
        self.sim.bb_ram = boostball::bb_map(&self.map_def) && (!self.is_private || self.settings["rules"]["bbDemo"].as_f64().map_or(true, |v| v != 0.0));
        self.bb_before_step();
        // (piecesBefore: where each ball is before the step, for the cannons, cannon.rs)
        self.cannons_before();
        // (B3World.subGravity: a gravity map's props pulled in every substep, contraptions.rs)
        self.ct_sub_gravity();
        // (Builder run's pieces pulled the same way, buildpieces.rs)
        self.bp_before();
        drop(_sp);
        crate::tickrate::MoveMid { order, held }
    }
    /// step_move after the world's step: the afters, the power ticks, the touches begun and the air
    pub(crate) fn step_move_post(&mut self, mid: crate::tickrate::MoveMid) {
        let crate::tickrate::MoveMid { order, held } = mid;
        let _sp = crate::sendprof::t(crate::sendprof::ST_AFTER);
        // (Room.slingTick: team slings launched in the step are done, teammech.rs; the page's predictor's are the page's
        // list, as physics.ts keeps them: predict.rs)
        if self.pred.is_none() {
            self.sling_tick();
        }
        // (trapsAfter: a gravity map's platforms, who left one and who landed on one, gravmovers.rs)
        if self.traps.gravity && !self.traps.movers.is_empty() {
            self.grav_movers_after();
        }
        // (ctAfter: crates all but stopped stop, contraptions.rs)
        self.ct_after();
        // (pitAfter: the pit balls stopped, sent home, snapped to the wire, pit.rs)
        self.pit_after();
        // (Builder run's pieces: speed and spin clamped, buildpieces.rs)
        self.bp_after();
        // (abilities.ts's post-solve: a big hit on a roped ball snaps its Grapple rope, abilities.rs)
        self.ab_post_solve();
        // (Boostball's on open ground: the big ball's climb from a hit, and its last toucher, boostball.rs)
        self.bb_post_solve();
        // (the egg's touches with walls and posts in that step: egg.rs)
        self.egg_touches();
        // (Rally: who touched the big ball last, rally.rs; Hockey's puck too, hockey.rs)
        self.rally_touches();
        self.hockey_touches();
        // (Ground Pounds landing, then the gravity powerups' moments told: gravity.rs)
        if self.grav.is_some() {
            self.pound_land();
            self.slope_foot_after();
            self.grav_events();
        }
        // (iceAfter: each frozen ball put back where it was, still)
        for &(h, x, y, a) in &held {
            self.sim.set_transform(h, x, y, a);
            self.sim.set_velocity(h, 0.0, 0.0);
            self.sim.set_angular_velocity(h, 0.0);
        }
        // (stairsAfter, after iceAfter: up or down a floor across a stair, layers.rs)
        self.layers_after_step(&held);
        // (piecesAfter: cannon rests, and balls rolling into a free cannon taken in, cannon.rs)
        self.cannons_after();
        // (physics.ts kicks: the bumpers kick what touches them, bumpers.rs)
        self.bumper_kicks();
        // (physics.ts powerTicks' oily tracks, after the step: newest body first)
        if !self.oil.is_empty() || self.players.iter().any(|p| p.oily > 0) {
            let mut order: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].h >= 0 && self.players[k].alive).collect();
            order.sort_by(|a, b| self.players[*b].born.cmp(&self.players[*a].born));
            for k in order {
                self.oily_tick(k);
            }
        }
        // (physics.ts powerTicks, after the step: paralysis and slowing count down, live balls only)
        // (with Jump on a dash rest runs only once the ball is down again, unless it holds an action powerup: a hop's
        // rest is 0, but an item's Dash or Blink in the air leaves one, rust-pads-1)
        let hop_rule = self.jump_on();
        let up: Vec<bool> = if hop_rule { (0..self.players.len()).map(|k| self.airborne(k)).collect() } else { vec![] };
        for (k, p) in self.players.iter_mut().enumerate() {
            if p.alive {
                if p.stun > 0 {
                    p.stun -= 1;
                }
                if p.slow > 0 {
                    p.slow -= 1;
                }
                if p.frozen > 0 {
                    p.frozen -= 1;
                }
                if p.dash_cd > 0 && !(hop_rule && p.pw.act == 0 && up[k]) {
                    p.dash_cd -= 1;
                }
            }
        }
        // (and a ball rolling onto a shock floor is paralyzed: traps.rs)
        let _pw = crate::sendprof::t(crate::sendprof::ST_POWER);
        // (the page's predictor: on any map, as physics.ts powerTicks counts the rearm down: predict.rs)
        if self.traps.z || self.pred.is_some() {
            self.shock_tick();
        }
        // (abilities.ts abilityArrows: the arrows' hits on balls, spent ones gone: arrows.rs)
        self.ability_arrows(&order);
        // (the blinks done this tick, everyone told; then physics.ts mineTicks: armed mines that go off throw the balls
        // near, and everyone hears a bomb: moves.rs)
        // (the page's predictor: its blinks read as they are, its mines as physics.ts mineTicks has them: predict.rs)
        if self.pred.is_some() {
            self.pred_mine_ticks();
        } else {
            self.blinks_done();
            self.mine_ticks();
        }
        // (server/abilities.ts abilityPops: the balls this tick's arrows pop, after stepWorld: arrows.rs)
        // (the page's predictor: the room's alone, its hits dropped: predict_modes.rs)
        if self.pred.is_some() {
            self.pz.abw.hits.clear();
        } else {
            self.ability_pops();
        }
        // (contraptions: a ball crushed by a motor, or touching a deadly one, pops: contraptions.rs)
        self.motor_pops();
        // (the countdown: every live ball back where it waits, still; room.ts after the step and
        // everything stepWorld does after it (the bumpers' kicks, the arrows' hits, the mines), so none of it moves it)
        if self.phase == PHASE_COUNTDOWN {
            for i in 0..self.players.len() {
                if self.players[i].alive && self.players[i].h >= 0 {
                    let (h, x, y) = (self.players[i].h, self.players[i].ppx, self.players[i].ppy);
                    self.sim.set_transform(h, x, y, 0.0);
                    self.sim.set_velocity(h, 0.0, 0.0);
                }
            }
        }
        // ball-on-ball rules: the touches that began, in the order the step reported them (their speeds as they began
        // were noted by the step, sim.rs touch_vel)
        for t in self.sim.touches.clone() {
            let Touch::Begin(sa, sb) = t;
            let (a, b) = (self.sim.shapes[sa as usize].as_ref().unwrap(), self.sim.shapes[sb as usize].as_ref().unwrap());
            // (a ball shape, boxy.rs: a touch begun twice in a step is counted once)
            if a.kind == Kind::Ball && b.kind == Kind::Ball && !(self.shape_now() != 0 && self.contacts.iter().any(|&(x, y)| (x, y) == (a.ball_id, b.ball_id) || (x, y) == (b.ball_id, a.ball_id))) {
                self.contacts.push((a.ball_id, b.ball_id));
            }
        }
        // (tag-met: the meetings this step, each touch's two balls as the step began it, sim.rs pushes them in twos)
        if self.tag_met && !self.sim.touch_vel.is_empty() {
            let began: Vec<(i32, (u64, f64, f64, f64, f64, f64))> = self.sim.touch_vel.clone();
            self.touch_pairs_note(&began);
        }
        for (h, v) in self.sim.touch_vel.drain(..) {
            self.touch_vel.insert(h, v);
        }
        if !self.touch_pair.is_empty() {
            self.touch_pairs_keep();
        }
        // (each ball's flight and landing, and balls that come to the same height while touching: air.rs)
        if self.pred.is_some() {
            self.pred_air_before();
        }
        self.air_after_step();
        drop(_pw);
    }
    /// Room.timerTick: respawns (only while the game runs), powerups ending, features coming back
    fn timers(&mut self) {
        // (a group's start timer, custom.rs; a scrim's check, scrims.rs)
        self.custom_tick();
        self.matches_tick();
        // (comesBack: not once the game is over, nor a Light trails ball out for the round, trails.rs)
        let comes_back = self.phase != PHASE_ENDED && self.trails_may_respawn() && self.knock_may_respawn();
        // timers: respawns
        let t = self.tick;
        for i in 0..self.players.len() {
            let p = &self.players[i];
            // (a watcher has no ball to bring back; a neutral map ball, on team 0 too, has: spares.rs)
            if !p.alive && (p.team != 0 || p.ext.home.is_some()) && p.respawn_at != 0 && !p.spawn_shown && t + self.phys.spawn_warn >= p.respawn_at && comes_back && self.mini_may_respawn(i) && self.lives_may_respawn(i) {
                self.players[i].spawn_shown = true;
                if self.players[i].next_spawn.is_none() {
                    let at = self.pick_spawn(i);
                    self.players[i].next_spawn = at;
                    if let Some((x, y)) = at {
                        self.events.push(Event::SpawnAt { id: self.players[i].id, x, y, l: self.spot_l(i), at: None, why: None });
                    }
                }
            }
            let p = &self.players[i];
            if !p.alive && (p.team != 0 || p.ext.home.is_some()) && p.respawn_at != 0 && t >= p.respawn_at && comes_back && self.mini_may_respawn(i) && self.lives_may_respawn(i) {
                self.spawn(i);
            }
            for k in 0..POWERUPS.len() {
                if self.players[i].pu[k] != 0 && self.players[i].pu[k] <= t {
                    self.players[i].pu[k] = 0;
                    self.events.push(Event::PuEnd { id: self.players[i].id, kind: k });
                }
            }
            self.st_play_tick(i);
        }
        // (won by hold time: each carrier's team holds a tick more, holdwin.rs)
        self.hold_win_tick();
        // (unclaimed orbs change, MapDef.puReroll: purules.rs)
        if t % 15 == 0 && self.phase != PHASE_ENDED {
            self.reroll_orbs(t);
        }
        // features back (timerTick: a boost's cool-down over)
        for i in 0..self.feats.len() {
            let f = &self.feats[i];
            // (a hazard's u is when it was set off or switched, not a cool-down: traps.rs)
            if f.u != 0 && t >= f.u && !f.kind.hazard() {
                if f.kind == FeatKind::Powerup {
                    let own_ok = |k: usize, f: &Feat| f.pick.is_empty() || f.pick.contains(&k);
                    let kind = match self.pu_next.remove(&i) {
                        Some(k) if self.pu_kinds.contains(&k) && own_ok(k, &self.feats[i]) => k,
                        _ => self.pick_powerup(i),
                    };
                    self.set_feat(i, 1 + kind as u32, 0);
                    self.pu_shown_at(i, t);
                } else {
                    self.set_feat(i, 1, 0);
                }
            }
        }
        // (the concede vote, the ranked game's facts; `rated` with the scoreboard after the snapshot: ranked.rs)
        if t % 60 == 0 {
            // (a ranked match's holds, short sides and bot seats: rankedmatch.rs)
            self.lr_tick();
            self.concede_check();
            self.rk_tick();
            if self.phase != PHASE_ENDED {
                self.rated_due = true;
            }
        }
        // (an open seat goes to whoever has waited longest for one, once a second, while the game isn't over)
        // (stay and chat, skip wait and the skip vote: someone left or went to watch, or fewer are needed now)
        // (the AFK bubbles; a people-only room's stale stand-ins go: seathold.rs)
        // (idle players: the AFK move before the bubbles; idle.rs)
        if t % 60 == 0 {
            // (a mode with no AFK move: Dungeon's, dungeon.rs; Hangout's, hang.rs)
            // (away replaces it in public matchmade games: idle.rs away_tick, below)
            if !self.dg_no_afk() && !self.hang_on() && !self.away_public() {
                self.afk_move(&idle::AFK);
            }
            // (a quick flip to watching and back, said once it settles: watching.rs)
            self.announce_tick();
            self.afk_tick();
        }
        if t % 60 == 0 && self.seats.human_only && self.next.bots_off && !self.seats.driven.is_empty() {
            self.drop_stale_driven();
        }
        if t % 60 == 0 && !self.next.bot_votes.is_empty() {
            self.check_bot_vote();
        }
        if t % 60 == 0 && self.phase == PHASE_ENDED && !self.is_private {
            self.check_chill();
        }
        if t % 60 == 0 && !self.next.wait_votes.is_empty() {
            self.check_skip_wait();
        }
        if t % 60 == 0 && !self.skip_votes.is_empty() {
            self.check_skip();
        }
        // (group-hold: a group's member World sent to watch is let go first, once the teams are full of people: groups.rs)
        if t % 60 == 0 {
            self.group_hold_tick();
        }
        // (not in a ranked game, whose seats come from the ranked line; nor into a seat a group's hold keeps, groups.rs)
        if t % 60 == 0 && self.phase != PHASE_ENDED && self.players.iter().any(|p| p.waiting && p.team == 0) && !self.ranked_live() {
            let mut line: Vec<(bool, u32, u8)> = self.players.iter().filter(|p| p.waiting && p.team == 0 && p.bot.is_none()).map(|p| (!p.ext.grp.first, p.joined, p.id)).collect();
            line.sort_by_key(|x| (x.0, x.1));
            for (_, _, id) in line {
                let (r, b) = (self.team_count(1, false), self.team_count(2, false));
                // (3 or 4 teams: the emptiest with a seat, fourteams.rs)
                let four = if self.n_teams() > 2 { Some(self.emptiest_team(true)) } else { None };
                if four == Some(None) || (four.is_none() && r.min(b) >= self.team_size) {
                    break;
                }
                let team = four.flatten().unwrap_or(if r <= b { 1 } else { 2 });
                // (the emptiest team: when its seat is a hold's, every seat is)
                if self.held_seat(team) {
                    break;
                }
                let Some(i) = self.idx(id) else { continue };
                // (their line is set_team's: watching.rs)
                self.set_team(i, team, true);
                let Some(i) = self.idx(id) else { continue };
                self.players[i].ext.last_active = t;
            }
        }
        // (away in a public game: warned, then out; a game nobody plays closes; idle.rs, after the line's seats)
        if t % 60 == 0 {
            self.away_tick(idle::away_rule());
        }
        // (idle a long while: to watch, then out; idle.rs)
        if t % 60 == 0 {
            self.long_idle(&idle::LONG);
        }
    }

    fn set_feat(&mut self, i: usize, s: u32, u: u32) {
        let f = &mut self.feats[i];
        if f.s == s && f.u == u {
            return;
        }
        f.s = s;
        f.u = u;
        // (featWire: a Mystery game's orb that's up goes out hidden, powers.rs)
        let s = self.feat_wire(i, s);
        self.events.push(Event::Feat { i, s, u });
    }

    /// Room.featStates: every feature's state for an init, one entry a map feature in order: `i`, `s`, and `u` when
    /// it isn't 0 (featWire: an orb that's up is its kind here; a Mystery game's hidden kind isn't ported, from_map
    /// refuses one)
    pub fn feats_json(&self) -> serde_json::Value {
        serde_json::Value::Array(self.feats.iter().enumerate().map(|(i, f)| {
            let s = self.feat_wire(i, f.s);
            let mut v = if f.u != 0 { serde_json::json!({ "i": i, "s": s, "u": f.u }) } else { serde_json::json!({ "i": i, "s": s }) };
            // (portal-route: a Turn portal's counts, `c`, [ball id, count] for each ball with one: the page's own count
            // starts here, portalroute.rs turns_wire)
            if let Some(c) = self.turns_wire(i) {
                v["c"] = c;
            }
            v
        }).collect())
    }

    /// Room.backAt: when a used boost, bomb or powerup comes back (its own MapDef.tileRest, else the game's; 0 never;
    /// a rest of 0 still waits a tick)
    fn back_at(&self, fi: usize, now: u32, dflt: u32) -> u32 {
        // (pad-instant: the next tick, pads.rs)
        if self.pad_now(fi) {
            return now + 1;
        }
        match self.feats[fi].rest {
            None => now + dflt,
            Some(r) if r < 0 => 0,
            Some(r) => now + r.max(1) as u32,
        }
    }
    /// Room.detonate: a map bomb goes off (and comes back after its time)
    fn detonate(&mut self, fi: usize, by: Option<usize>) {
        self.detonate_at(fi, by, by.is_none())
    }
    /// (a button's press, already counted: pads.rs)
    fn detonate_by(&mut self, fi: usize, by: Option<usize>) {
        self.detonate_at(fi, by, false)
    }
    fn detonate_at(&mut self, fi: usize, by: Option<usize>, count: bool) {
        if self.feats[fi].s == 0 {
            return;
        }
        // (pad-instant: it stays up, and every ball in its trigger counts as fired; a button's press counts against the
        // tick's cap, pads.rs)
        let inst = self.pad_now(fi);
        if inst {
            if count && !self.pad_take_bomb(fi) {
                return;
            }
        } else {
            let back = self.back_at(fi, self.tick, self.phys.bomb_cooldown);
            self.set_feat(fi, 0, back);
        }
        // (who set it off: a bomb on their stats)
        if let Some(b) = by.filter(|_| self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) {
            self.players[b].ext.stats.bombs += 1;
        }
        let (x, y) = (self.feats[fi].cx, self.feats[fi].cy);
        self.events.push(Event::Bomb { f: fi, x, y });
        // (only the balls on its own layer: layers.rs)
        self.blast_on(self.feats[fi].layer as i32);
        self.launch = launchjump::Launch::Bomb(fi);
        self.explode(x, y, self.phys.bomb_radius, self.phys.bomb_impulse);
        self.launch = launchjump::Launch::None;
        self.blast_on(-1);
        if inst {
            self.pad_bomb_marks(fi);
        }
    }
    /// physics.ts onTeamTile: does the ball at (x, y) touch a speed tile of its team (or a neutral one)? By the map's
    /// flat cell index, as the TypeScript reads it
    fn on_team_tile(&self, x: f64, y: f64, team: u8, fl: u8) -> bool {
        let r = self.phys.ball_radius;
        // (the tiles of the ball's own layer: layers.rs)
        let by_cell = self.cells_on(fl);
        for cy in (y - r).floor() as i64..=(y + r).floor() as i64 {
            for cx in (x - r).floor() as i64..=(x + r).floor() as i64 {
                let idx = cy * self.w as i64 + cx;
                if idx < 0 || idx as usize >= by_cell.len() {
                    continue;
                }
                if !by_cell[idx as usize].iter().any(|&fi| { let f = &self.feats[fi]; f.kind == FeatKind::Speed && (f.team == team || f.team == 0) }) {
                    continue;
                }
                let (cxf, cyf) = (cx as f64, cy as f64);
                let nx = cxf.max(x.min(cxf + 1.0));
                let ny = cyf.max(y.min(cyf + 1.0));
                if (x - nx) * (x - nx) + (y - ny) * (y - ny) < r * r {
                    return true;
                }
            }
        }
        false
    }
    /// the orbs as loadMap and resetGame set them: empty until the first spawn time, each one's next powerup picked
    fn reset_orbs(&mut self) {
        for fi in 0..self.feats.len() {
            if self.feats[fi].kind == FeatKind::Powerup {
                let u = self.tick + self.phys.powerup_first;
                self.set_feat(fi, 0, u);
                self.choose_next(fi);
            }
        }
    }
    /// the room benchmark's start with every orb up (BENCH_ORBS=1): each shows the powerup it was going to give, as
    /// at its first spawn, so a 10 s run takes and uses them (no Math.random draw: the kinds are the picked ones)
    pub fn orbs_up(&mut self) {
        for fi in 0..self.feats.len() {
            if self.feats[fi].kind == FeatKind::Powerup && self.feats[fi].s == 0 {
                if let Some(k) = self.pu_next.remove(&fi) {
                    self.set_feat(fi, 1 + k as u32, 0);
                }
            }
        }
        self.events.clear();
    }
    /// the facade's resetMassData for a ball: its own mass back (physics.ts iced)
    fn reset_mass(&mut self, k: usize) {
        let p = &mut self.players[k];
        p.iced = false;
        p.mass = p.base_mass;
        p.inertia = p.base_inertia;
        unsafe { crate::tb2::tb_body_set_mass(p.h, p.base_mass as f32, 0.0, 0.0, p.base_inertia as f32) };
    }
    /// Room.puEnters
    fn pu_enters(&mut self, i: usize, fi: usize) -> bool {
        if !self.pu_roll_in {
            return true;
        }
        if self.players[i].pu_in.contains(&fi) {
            return false;
        }
        self.players[i].pu_in.push(fi);
        true
    }
    pub fn give_powerup(&mut self, i: usize, kind: usize) {
        self.give_powerup_for(i, kind, None)
    }
    /// givePowerup with its time (ticks; None: the kind's usual, rules.ts powerupTicks)
    fn give_powerup_for(&mut self, i: usize, kind: usize, ticks: Option<u32>) {
        assert!(rotations::PLAYED_PU.contains(&POWERUPS[kind]) || kind == spinrocket::PU_ROCKET || kind == spinrocket::PU_SPIN || (gravity::PU_TRIPLE..=gravity::PU_JET).contains(&kind), "{} isn't ported yet (PLAN.md step 3)", POWERUPS[kind]);
        let t = self.tick;
        // (a new one replaces the others of its groups (constants.ts POWER_GROUPS: one Space move, one bomb, one size,
        // one weight, one field), in replacedBy's order)
        let mut rep = vec![];
        for o in powers::replaced_by(kind) {
            if self.players[i].pu[o] > t {
                self.players[i].pu[o] = 0;
                rep.push(o);
                self.events.push(Event::PuEnd { id: self.players[i].id, kind: o });
            }
        }
        // (rules.ts powerupTicks: the game's powerup time, times the kind's own share, POWER.length)
        let share = match POWERUPS[kind] { "invis" => 0.9, "shrink" | "grow" | "brake" | "light" | "bouncy" => 1.5, "magnet" | "repel" | "oil" => 0.75, _ => 1.0 };
        self.players[i].pu[kind] = t + ticks.unwrap_or(js_round(self.phys.powerup_duration as f64 * share) as u32);
        self.players[i].pu_at[kind] = t;
        if kind == PU_GRIP && self.players[i].ot_juke_own.is_some() {
            self.players[i].ot_juke_own = Some(self.players[i].pu[PU_GRIP]);
        }
        if kind == PU_DASH {
            self.players[i].dash = POWER_DASH_CHARGES;
        }
        if kind == PU_OIL {
            self.players[i].oil = POWER_OIL_CHARGES;
        }
        if kind == PU_SITTER {
            self.players[i].sit = SITTER_CHARGES;
        }
        if kind == PU_GRAPPLE {
            self.players[i].grapple = GRAPPLE_CHARGES;
        }
        if kind == gravity::PU_JET {
            self.players[i].gj.jet = gravity::JET_CHARGES;
        }
        if kind == powers::PU_BLINK && self.players[i].h >= 0 {
            self.players[i].pw.blink = moves::BLINK_CHARGES;
        }
        if kind == powers::PU_HEAVY && self.players[i].h >= 0 {
            self.players[i].pw.hvy = powers::HEAVY_TICKS;
        }
        if kind == spinrocket::PU_ROCKET || kind == spinrocket::PU_SPIN {
            self.sr_give(i, kind);
        }
        self.events.push(Event::Pu { id: self.players[i].id, kind, rep });
    }
    /// Room.pickPowerup: at random from the orb's own picks this game allows, else from all it allows
    fn pick_powerup(&mut self, fi: usize) -> usize {
        let own: Vec<usize> = self.feats[fi].pick.iter().copied().filter(|k| self.pu_kinds.contains(k)).collect();
        let from = if own.is_empty() { self.pu_kinds.clone() } else { own };
        let r = self.random();
        from[(r * from.len() as f64).floor() as usize]
    }
    fn choose_next(&mut self, fi: usize) {
        let k = self.pick_powerup(fi);
        self.pu_next.insert(fi, k);
    }
    /// a button's presser's id and team: a ball in the room, or a ghost of one that left while its press holds
    pub(crate) fn holder_id(&self, h: usize) -> u8 {
        if h >= GHOST { self.hold_ghosts[h - GHOST].0 } else { self.players[h].id }
    }
    pub(crate) fn holder_team(&self, h: usize) -> u8 {
        if h >= GHOST { self.hold_ghosts[h - GHOST].1 } else { self.players[h].team }
    }
    /// Room.pressersOf: the balls holding any of these buttons, newest press first (ties in the order met)
    fn pressers_of(&self, buttons: &[usize]) -> Vec<usize> {
        let mut at: Vec<(usize, i64)> = vec![];
        for &b in buttons {
            let since = self.press_since.get(&b);
            for &h in &self.pressed[b] {
                let id = self.holder_id(h);
                let s = since.and_then(|v| v.iter().find(|e| e.0 == id)).map(|e| e.1 as i64).unwrap_or(self.tick as i64);
                match at.iter_mut().find(|e| e.0 == h) {
                    Some(e) => e.1 = e.1.max(s),
                    None => at.push((h, (-1i64).max(s))),
                }
            }
        }
        at.sort_by(|a, b| b.1.cmp(&a.1));
        at.into_iter().map(|e| e.0).collect()
    }
    /// Room.gateKiller: who gets the tag for a gate pop, the newest presser of the other team (none for a gate deadly
    /// to the victim in its own state)
    fn gate_killer(&self, gate: usize, victim: usize) -> Option<usize> {
        let vt = self.players[victim].team;
        let d = self.feats[gate].gate_default;
        if d == 1 || (d == 2 && vt != 1) || (d == 3 && vt != 2) {
            return None;
        }
        for &h in self.gate_by.get(&gate).map(|v| v.as_slice()).unwrap_or(&[]) {
            // (a presser gone from the game, a held button's ghost, gets no tag: gateKiller's players.get check)
            if h == victim || h >= GHOST || self.players[h].team == vt {
                continue;
            }
            return Some(h);
        }
        None
    }
    /// Room.updateSwitches for buttons and gates (crates and a map script's holds: crate_presses, contraptions.rs): held
    /// buttons, each button's press (setting off its bombs), then each wired gate's state from its buttons' pressers
    fn update_switches(&mut self) {
        let t = self.tick;
        // (buttons a map script holds down, as a crate does: Room.crateOn, scriptroom.rs; None: no crate this tick)
        let mut crate_ = self.crate_presses();
        let crated = |c: &Option<Vec<usize>>, b: usize| c.as_ref().map_or(false, |v| v.contains(&b));
        for fi in 0..self.feats.len() {
            let f = &self.feats[fi];
            if f.kind != FeatKind::Button || f.hold == 0 {
                continue;
            }
            if !self.pressed[fi].is_empty() || crated(&crate_, fi) {
                let until = if f.hold < 0 { u32::MAX } else { t + f.hold as u32 };
                self.button_holds.insert(fi, (self.pressed[fi].clone(), until));
                if let Some(k) = self.script.as_mut() {
                    if crated(&crate_, fi) { k.hold_crate.insert(fi); } else { k.hold_crate.remove(&fi); }
                }
                let c = crated(&crate_, fi);
                self.ct_hold_crate(fi, c);
            } else if let Some((by, until)) = self.button_holds.get(&fi).cloned() {
                if t < until {
                    self.pressed[fi] = by;
                    if let (Some(c), true) = (crate_.as_mut(), self.script.as_ref().map_or(false, |k| k.hold_crate.contains(&fi)) || self.ct_held_by_crate(fi)) {
                        c.push(fi);
                    }
                } else {
                    self.button_holds.remove(&fi);
                }
            }
        }
        for fi in 0..self.feats.len() {
            if self.feats[fi].kind != FeatKind::Button {
                continue;
            }
            let holders = self.pressed[fi].clone();
            if !holders.is_empty() {
                let ids: Vec<u8> = holders.iter().map(|&h| self.holder_id(h)).collect();
                let since = self.press_since.entry(fi).or_default();
                for &id in &ids {
                    if !since.iter().any(|e| e.0 == id) {
                        since.push((id, t));
                    }
                }
                if since.len() > ids.len() {
                    since.retain(|e| ids.contains(&e.0));
                }
            } else {
                self.press_since.remove(&fi);
            }
            let was = self.feats[fi].s;
            let now = if holders.is_empty() && !crated(&crate_, fi) { 0 } else { 1 };
            if now != 0 && was == 0 {
                for k in 0..self.feats[fi].targets.len() {
                    let tg = self.feats[fi].targets[k];
                    if self.feats[tg].kind == FeatKind::Bomb {
                        // (a ghost first: a bomb set off by a ball no longer in the game is nobody's here)
                        let by = holders.first().copied().filter(|&h| h < GHOST);
                        // (pad-instant: a press counts against the tick's cap as a ball's would, pads.rs)
                        if self.pad_now(tg) && !self.pad_take_bomb(tg) {
                            continue;
                        }
                        self.detonate_by(tg, by);
                    }
                }
            }
            self.set_feat(fi, now, 0);
        }
        for k in 0..self.gate_buttons.len() {
            let (gate, buttons) = self.gate_buttons[k].clone();
            // (a button wall: bwalls.rs)
            if self.feats[gate].kind == FeatKind::Bwall {
                // (a crate on one of its buttons holds it too, rust-pads-2)
                let by_crate = buttons.iter().any(|&b| crated(&crate_, b));
                self.bwall_switch(gate, &buttons, by_crate);
                continue;
            }
            if self.feats[gate].kind != FeatKind::Gate {
                continue;
            }
            // (a crate counts as a press by nobody's team)
            let (mut red, mut blue, mut any) = (0, 0, buttons.iter().any(|&b| crated(&crate_, b)));
            for &b in &buttons {
                for &p in &self.pressed[b] {
                    any = true;
                    match self.holder_team(p) {
                        1 => red += 1,
                        2 => blue += 1,
                        _ => {}
                    }
                }
            }
            let dflt = self.feats[gate].gate_default;
            // (gatePressed 'team': the pressing team's color; both teams pressing puts it back to its own state)
            let state = if any { if red > 0 && blue == 0 { 2 } else if blue > 0 && red == 0 { 3 } else { dflt } } else { dflt };
            if any && ((red > 0) != (blue > 0)) {
                let by = self.pressers_of(&buttons);
                self.gate_by.insert(gate, by);
            } else {
                self.gate_by.remove(&gate);
            }
            // (a map script holding it wins over its buttons)
            let state = self.script_gate(gate).unwrap_or(state);
            self.set_feat(gate, state, 0);
        }
    }
    /// Room.tileRules: the features in the cells under the ball, row by row, each cell's in order
    fn tile_rules(&mut self, i: usize) {
        let _tr = crate::sendprof::t(crate::sendprof::TILE_RULES);
        let h = self.players[i].h;
        let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
        // (the ball's own size: Shrink and Grow change it)
        let r = self.radius_of(i);
        // (a portal's lock lets go once the ball is off it)
        let lk = self.players[i].portal_lock;
        if lk >= 0 {
            let lp = &self.feats[lk as usize];
            let (dx, dy) = (x - lp.cx, y - lp.cy);
            if dx * dx + dy * dy >= (r + self.phys.portal_radius) * (r + self.phys.portal_radius) {
                self.players[i].portal_lock = -1;
            }
        }
        // (a swap pad takes you again only once you've rolled off it: swappad.rs)
        self.pad_lock_off(i, x, y, r);
        // (in the air you pass over everything on the floor, air.rs; in a cannon nothing on the floor reaches you, cannon.rs)
        if self.flying(i) || self.in_cannon(i) {
            return;
        }
        // (the instant pads this ball has left, pads.rs)
        self.pad_left(i, x, y, r);
        // (the orbs this ball has rolled out of)
        if !self.players[i].pu_in.is_empty() {
            let pr = self.phys.powerup_radius;
            let feats = &self.feats;
            self.players[i].pu_in.retain(|&fi| { let f = &feats[fi]; (x - f.cx) * (x - f.cx) + (y - f.cy) * (y - f.cy) < (r + pr) * (r + pr) });
        }
        // (a deadly drawn wall: touching its edge pops you, as a spike does; drawn.rs)
        // (a multi-layer map: the ball's own layer's, layers.rs)
        if self.deadly_on(self.floor_of(i)).map_or(false, |d| d.touch(x, y, r + 0.04)) {
            self.pop(i, None, "spike", None);
            return;
        }
        let (x0, x1, y0, y1) = ((x - r).floor() as i32, (x + r).floor() as i32, (y - r).floor() as i32, (y + r).floor() as i32);
        let t = self.tick;
        // (free objects' features are listed in every cell round them: each counts once, freeobjs.rs)
        let mut once: Vec<usize> = vec![];
        // (only what's on the ball's own layer: layers.rs)
        let fl = self.floor_of(i);
        for cy in y0..=y1 {
            for cx in x0..=x1 {
                if cx < 0 || cy < 0 || cx >= self.w || cy >= self.h {
                    continue;
                }
                let src = &self.cells_on(fl)[(cy * self.w + cx) as usize];
                let mut short = [0usize; 8];
                let long: Vec<usize>;
                let cell: &[usize] = if src.len() <= short.len() {
                    short[..src.len()].copy_from_slice(src);
                    &short[..src.len()]
                } else {
                    long = src.clone();
                    &long
                };
                for &fi in cell {
                    if !self.players[i].alive {
                        return;
                    }
                    if self.fo.any && self.fo.obj(fi) {
                        if once.contains(&fi) {
                            continue;
                        }
                        once.push(fi);
                    }
                    let f = self.feats[fi].clone();
                    let near = |rr: f64| { let (dx, dy) = (x - f.cx, y - f.cy); dx * dx + dy * dy < (r + rr) * (r + rr) };
                    match f.kind {
                        FeatKind::Flag => {
                            if near(self.flag_radius) {
                                self.flag_rule(i, fi);
                            }
                        }
                        FeatKind::Boost => {
                            let p = &self.players[i];
                            if f.s != 0 && (f.team == 0 || f.team == p.team) && near(self.phys.boost_radius) && (!self.pad_now(fi) || self.pad_take(i, fi)) {
                                let p = &self.players[i];
                                let (mut nx, mut ny) = (p.pvx, p.pvy);
                                let mut sp = js_hypot(nx, ny);
                                // (a free boost with an arrow launches along it, freeobjs.rs)
                                if let Some(d) = self.fo.dir(fi) {
                                    (nx, ny) = d;
                                    sp = 1.0;
                                } else if sp < 0.2 {
                                    let k = p.keys;
                                    nx = (if k & 8 != 0 { 1.0 } else { 0.0 }) - (if k & 4 != 0 { 1.0 } else { 0.0 });
                                    ny = (if k & 2 != 0 { 1.0 } else { 0.0 }) - (if k & 1 != 0 { 1.0 } else { 0.0 });
                                    sp = js_hypot(nx, ny);
                                    if sp == 0.0 {
                                        sp = 1.0;
                                    }
                                }
                                let b = self.sim.body(h);
                                let (ux, uy) = (nx / sp, ny / sp);
                                let (vx, vy) = (b.vx, b.vy);
                                // (physics.ts boostOnTeamTile: on your team's tile, or a tile back the way you came,
                                // superBoostLive.ts; not while carrying)
                                let team = self.players[i].team;
                                let tt = self.players[i].carrying < 0 && (self.on_team_tile(x, y, team, fl) || self.on_team_tile(x - ux, y - uy, team, fl));
                                let (bx, by) = self.boosted(vx, vy, ux, uy, tt);
                                self.sim.set_velocity(h, bx, by);
                                // (launch-jump: a launch up gives the jumps back, launchjump.rs)
                                let reach = r + self.phys.boost_radius;
                                self.launch_jump(i, uy, Some((f.cx, f.cy, reach)));
                                // (pad-instant: it stays up, pads.rs)
                                if !self.pad_now(fi) {
                                    let back = self.back_at(fi, t, self.phys.boost_cooldown);
                                    self.set_feat(fi, 0, back);
                                }
                                self.events.push(Event::Boost { id: self.players[i].id, f: fi });
                            }
                        }
                        FeatKind::Bomb => {
                            let (dx, dy) = (x - f.cx, y - f.cy);
                            if f.s != 0 && dx * dx + dy * dy < self.phys.bomb_trigger * self.phys.bomb_trigger && (!self.pad_now(fi) || self.pad_take(i, fi)) {
                                self.detonate(fi, Some(i));
                            }
                        }
                        FeatKind::Button => {
                            if near(self.phys.button_radius) {
                                self.pressed[fi].push(i);
                            }
                        }
                        FeatKind::Gate => {
                            let team = self.players[i].team;
                            let blocks = f.s == 1 || (f.s == 2 && team != 1) || (f.s == 3 && team != 2);
                            // (p.gatePass: the moment after a bomb went off at a gate, a spike or a black hole: bombsave.rs)
                            let ins = self.phys.gate_inset;
                            if blocks && t >= self.players[i].gate_pass && gate_touch(x, y, r, f.x, f.y, f.diag, ins) {
                                if self.has_bomb(i) {
                                    // (a Rolling Bomb goes off instead, and buys a moment to get through; blast fires a
                                    // Freeze Bomb, then a Shock, before it, and only the Rolling Bomb's moment covers
                                    // spikes and black holes too: bombsave.rs)
                                    let rolling = self.players[i].pu[PU_FREEZE] <= t && self.players[i].pu[PU_SHOCK] <= t;
                                    self.blast(i);
                                    self.players[i].gate_pass = t + self.phys.gate_pass;
                                    if rolling && !bombsave::off() {
                                        self.players[i].spike_pass = t + self.phys.gate_pass;
                                    }
                                    continue;
                                }
                                let killer = self.gate_killer(fi, i);
                                let (x0, y0) = (self.players[i].ppx, self.players[i].ppy);
                                let at = first_touch(x0, y0, x, y, |a, b| gate_touch(a, b, r, f.x, f.y, f.diag, ins));
                                self.pop(i, killer, "gate", Some(at));
                            }
                        }
                        FeatKind::Portal => {
                            let team = self.players[i].team;
                            if f.team != 0 && f.team != team {
                                continue;
                            }
                            let locked = fi as i32 == self.players[i].portal_lock;
                            // (not before its portalReady: a swap's landing, moves.rs)
                            if f.s == 0 || locked || self.players[i].pw.portal_ready > t || !near(self.phys.portal_radius) {
                                continue;
                            }
                            // where to: a routed portal's exit (portalroute.rs: never a draw), else one of the ready
                            // exits by weight (a draw of Math.random), else its one trip
                            let mut xk: i8 = -1;
                            let (to, pair, to_l) = if let Some(pick) = self.route_pick(fi, i) {
                                let Some(k) = pick else { continue };
                                xk = k as i8;
                                let e = &f.exits[k];
                                (e.to, e.pair, e.to_layer)
                            } else if !f.exits.is_empty() {
                                let ready: Vec<Exit> = f.exits.iter().filter(|e| e.pair.map_or(true, |p| self.feats[p].s != 0)).cloned().collect();
                                if ready.is_empty() {
                                    continue;
                                }
                                let r0 = self.random();
                                let total = ready.iter().fold(0.0, |a, e| a + e.w);
                                let mut xr = r0 * total;
                                let mut pick = ready.last().unwrap().clone();
                                for e in &ready {
                                    if xr < e.w {
                                        pick = e.clone();
                                        break;
                                    }
                                    xr -= e.w;
                                }
                                (pick.to, pick.pair, pick.to_layer)
                            } else {
                                let Some(to) = f.to else { continue };
                                if f.pair.map_or(false, |p| self.feats[p].s == 0) {
                                    continue;
                                }
                                (to, f.pair, f.to_layer)
                            };
                            // (a free portal sends you to its pair's exact point, freeobjs.rs)
                            let (tx, ty) = match self.fo.to_at(fi) {
                                Some(p) if f.exits.is_empty() => p,
                                _ => (to.0 + 0.5, to.1 + 0.5),
                            };
                            // (portal-sit: an exit a ball covers completely, beside it and no shove, portalsit.rs)
                            let sit = self.portal_sit(i, x, y, f.cx, f.cy, tx, ty, to_l, pair);
                            let (ox, oy) = sit.map_or((tx, ty), |s| (s.0, s.1));
                            self.sim.set_transform(h, ox, oy, 0.0);
                            // (portal-sit-2: beside the sitter, no speed toward it, portalsit.rs sit_speed; on a back
                            // side, no tag between the two for a moment: sit_window_open)
                            if let Some((_, _, ux, uy, s, k)) = sit {
                                let (vx, vy) = (self.sim.body(h).vx, self.sim.body(h).vy);
                                let (nx, ny) = portalsit::sit_speed(vx, vy, ux, uy);
                                if (nx, ny) != (vx, vy) {
                                    self.sim.set_velocity(h, nx, ny);
                                }
                                self.sit_window_open(i, s, k);
                            }
                            // (to the layer it leads to, and the shove on that layer: layers.rs)
                            let shove_on = self.portal_floor(i, to_l);
                            if self.phys.portal_shove_radius > 0.0 && sit.is_none() {
                                self.blast_on(shove_on);
                                self.explode_but(tx, ty, self.phys.portal_shove_radius, self.phys.portal_shove_impulse, Some(i));
                                self.blast_on(-1);
                            }
                            let rest = f.rest.unwrap_or(self.phys.portal_cooldown as i64);
                            if rest != 0 {
                                self.set_feat(fi, 0, t + rest as u32);
                                if let Some(p) = pair {
                                    self.set_feat(p, 0, t + rest as u32);
                                }
                            }
                            // (portalChainLive.ts: only the portal it comes out of is locked: the pair, else a portal
                            // within half a tile of where it lands)
                            self.players[i].portal_lock = match pair {
                                Some(p) => p as i32,
                                None => {
                                    let (mut best, mut bd) = (-1i32, 0.25f64);
                                    for (k, g) in self.feats.iter().enumerate() {
                                        if g.kind != FeatKind::Portal || g.layer != to_l {
                                            continue;
                                        }
                                        let d = (g.cx - tx) * (g.cx - tx) + (g.cy - ty) * (g.cy - ty);
                                        if d < bd {
                                            bd = d;
                                            best = k as i32;
                                        }
                                    }
                                    best
                                }
                            };
                            self.events.push(Event::Portal { id: self.players[i].id, from: fi, to: pair.map_or(-1, |p| p as i64), x: xk });
                            return;
                        }
                        FeatKind::Swappad => {
                            if self.pad_rule(i, fi, x, y, r) {
                                return;
                            }
                        }
                        FeatKind::Spike => {
                            // (no modes running their own hazards on a ported map; a black hole as the set's holePop
                            // says: holes.rs)
                            let so = self.phys.spike_outer;
                            // (a ball up a ramp beside it is over it: ramps.ts rampAbove, air.rs)
                            // (a mode running spikes itself: Dungeon's hurt and push you off; a black hole still pops by its own rule, dungeon.rs)
                            if self.spike_pops(fi) && (!self.dg_own_hazards() || self.holes.as_ref().map_or(false, |hl| hl.is_black(fi))) && spike_touch(x, y, r, f.cx, f.cy, so) && !self.ramp_above(fl, x, y, f.cx, f.cy) {
                                // (bomb-spike: the moment after a bomb went off, and a bomb going off instead of the pop, as at a
                                // gate; bombsave.rs)
                                // (the Rolling Bomb only: a Freeze Bomb or a Shock holder pops as before)
                                if !bombsave::off() {
                                    if t < self.players[i].spike_pass {
                                        continue;
                                    }
                                    if self.players[i].pu[PU_BLAST] > t {
                                        self.blast_rolling(i);
                                        self.players[i].gate_pass = t + self.phys.gate_pass;
                                        self.players[i].spike_pass = t + self.phys.gate_pass;
                                        continue;
                                    }
                                }
                                let (x0, y0) = (self.players[i].ppx, self.players[i].ppy);
                                let at = first_touch(x0, y0, x, y, |a, b| spike_touch(a, b, r, f.cx, f.cy, so));
                                self.pop(i, None, "spike", Some(at));
                            }
                        }
                        // (a rally ball tile does nothing to a ball: its mars ball is a body of its own)
                        FeatKind::Rally | FeatKind::Egg | FeatKind::Bumper | FeatKind::Crumble | FeatKind::Bwall | FeatKind::Laser | FeatKind::Trap | FeatKind::Track | FeatKind::Spikesw | FeatKind::Sblock | FeatKind::Whitehole | FeatKind::Door | FeatKind::Exit => {}
                        // (a checkpoint: gravity maps only, cps.rs)
                        FeatKind::Checkpoint => {
                            if self.grav.is_some() && near(cps::CHECKPOINT_RADIUS) {
                                self.unlock_checkpoint(i, fi);
                            }
                        }
                        FeatKind::Endzone => {
                            // (any part of the ball over the tile counts)
                            let p = &self.players[i];
                            if self.nf && p.carrying >= 0 && f.team == self.goal_zone_team(p.team) && circle_touches_cell(x, y, r, cx as f64, cy as f64) {
                                self.capture(i);
                            }
                        }
                        FeatKind::Powerup => {
                            // (taken on coming into it: puEnters marks the orb even while it's empty)
                            if near(self.phys.powerup_radius) && self.pu_enters(i, fi) && f.s != 0 {
                                // (a rotating orb gives what it shows now: purules.rs)
                                let kind = self.orb_gives(fi);
                                self.give_powerup(i, kind);
                                if self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME {
                                    self.players[i].ext.stats.powerups += 1;
                                }
                                let back = self.back_at(fi, t, self.phys.powerup_respawn);
                                self.set_feat(fi, 0, back);
                                self.choose_next(fi);
                            }
                        }
                        FeatKind::Spawn | FeatKind::Speed => {}
                    }
                }
            }
        }
    }
    /// physics.ts boosted (TagBalls: physset.rs), Classic (boostTo set): you leave at a set speed the way you were going, the super boost's
    /// team-tile speed on top, and the larger axis at that speed (CLASSIC_TUNE)
    fn boosted(&self, vx: f64, vy: f64, ux: f64, uy: f64, team_tile: bool) -> (f64, f64) {
        let p = &self.phys;
        // (TagBalls: it adds, physset.rs)
        if !(p.boost_to > 0.0) {
            return physset::boosted_add(vx, vy, ux, uy, team_tile, p.max_speed, p.speed_tile_max, p.boost_impulse, p.super_boost);
        }
        let m = js_hypot(ux, uy);
        if m < 1e-6 {
            return (vx, vy);
        }
        let mut to = p.boost_to;
        if p.super_boost {
            let along = (vx * ux + vy * uy) / m;
            let extra = along.min(p.speed_tile_max) - p.max_speed;
            if extra > 0.5 && (team_tile || along <= p.speed_tile_max + 0.5) {
                to += extra;
            }
            // (SUPER_BOOST.on, mul 1.4)
            if team_tile {
                to += p.boost_to * (1.4 - 1.0);
            }
        }
        // (CLASSIC_TUNE.on)
        to *= m / ux.abs().max(uy.abs());
        ((ux / m) * to, (uy / m) * to)
    }

    /// settings.teamSize
    pub fn team_size(&self) -> usize {
        self.team_size
    }
    /// a ball's index by its id
    pub fn index_of(&self, id: u8) -> Option<usize> {
        self.idx(id)
    }
    /// the map this game plays (its MapDef)
    pub fn map_def(&self) -> &Value {
        &self.map_def
    }
    fn idx(&self, id: u8) -> Option<usize> {
        self.players.iter().position(|p| p.id == id)
    }
    fn shielded(&self, p: &Player) -> bool {
        (p.carrying >= 0 && p.shield_until > self.tick) || p.swap_safe > self.tick
    }
    /// Room.touch, capture the flag with no powerups: a carrier touched by an enemy pops (two carriers: both)
    fn touch(&mut self, a: u8, b: u8) {
        // (portal-sit-2's window: an arrival on a back side and its sitter, a moment after the trip, whatever the mode:
        // portalsit.rs)
        if self.sit_window_holds(a, b) {
            return;
        }
        let (Some(ia), Some(ib)) = (self.idx(a), self.idx(b)) else { return };
        let (pa, pb) = (self.players[ia].clone(), self.players[ib].clone());
        // (a mini-game for everyone for themselves: every touch between live balls is the game's, teammates' too, mini.rs)
        // (and only where the two balls meet, as touchAll asks ballsMeet: on one floor, at about one height, neither in a
        // cannon)
        if self.mini_touch_all() {
            if pa.alive && pb.alive && (pa.h < 0 || pb.h < 0 || self.balls_meet(ia, ib)) {
                self.mini_touch(ia, ib);
            }
            return;
        }
        // (Free for all: teammates too, teammech.rs)
        if !pa.alive || !pb.alive || !self.may_tag(ia, ib) {
            return;
        }
        // (at different heights, on a ramp or in the air: no touch, air.rs)
        if !self.balls_meet(ia, ib) {
            return;
        }
        // (Stomp: one landing on the other's head, a custom game's rule on a gravity map, stomp.rs)
        if self.stomp_touch(ia, ib) {
            return;
        }
        // (tagging off, ballrules.rs: a touch pops nobody, in any mode)
        if !self.tagging_on() {
            return;
        }
        // (Eggball: only the egg's holder pops, egg.rs; the room's own touch rules never apply)
        if self.eggs.egg.is_some() {
            return self.egg_touch(ia, ib);
        }
        // (Hangout: nobody pops unless the host turned Tagging on, hang.rs)
        if self.hang_no_tag() {
            return;
        }
        // (Infection: a zombie's touch turns a survivor, infect.rs; no tag rules either)
        if self.infect.is_some() {
            return self.infect_touch(ia, ib);
        }
        // (Light trails: no tagging, a touch only bumps, trails.rs)
        if self.trails.is_some() {
            return;
        }
        // (Knockout: no tagging either, a touch is a bump, knock.rs)
        if self.knock.is_some() {
            return;
        }
        // (a mini-game decides what a touch does, mini.rs)
        if self.mini.is_some() {
            return self.mini_touch(ia, ib);
        }
        // (Race: no tagging unless it's a race with powerups, race.rs)
        if self.race_touch() {
            return;
        }
        let t = self.tick;
        let (ah, bh) = (pa.pu[PU_HUNTER] > t, pb.pu[PU_HUNTER] > t);
        let mut saved = [false, false];
        // (a neutral map ball pops nobody, so it sets off no bomb either, spares.rs)
        for (k, (v, other_hunter, o)) in [(ia, bh, ib), (ib, ah, ia)].into_iter().enumerate() {
            let p = &self.players[v];
            let shock = p.carrying >= 0 && p.pu[PU_SHOCK] > t;
            if (p.carrying >= 0 || other_hunter) && !self.shielded(p) && (p.pu[PU_BLAST] > t || p.pu[PU_FREEZE] > t || shock) && !self.neutral_ball(o) {
                self.blast(v);
                saved[k] = true;
                // (a Shock throws nobody clear, so it buys its holder a moment before a tag counts again)
                if shock {
                    self.players[v].swap_safe = self.players[v].swap_safe.max(t + POWER_SHOCK_SAFE);
                }
            }
        }
        let (sa, sb) = (saved[0], saved[1]);
        if ah && bh {
            self.tag(ia, ib, "hunter", sa);
            self.tag(ib, ia, "hunter", sb);
            return;
        }
        if ah || bh {
            let (h, o, so, sh) = if ah { (ia, ib, sb, sa) } else { (ib, ia, sa, sb) };
            let cause = if self.players[o].carrying >= 0 { "tag" } else { "hunter" };
            self.tag(o, h, cause, so);
            if self.players[h].carrying >= 0 {
                self.tag(h, o, "tag", sh);
            }
            return;
        }
        let (ac, bc) = (self.players[ia].carrying >= 0, self.players[ib].carrying >= 0);
        // two carriers touching both pop (a kiss)
        // (a custom game's rules can turn the kiss off: two carriers just bump, rules.rs)
        if ac && bc && !rules::on(&self.settings["rules"], "kiss") {
            return;
        }
        if ac && bc {
            self.events.push(Event::Kiss { a: pa.id, b: pb.id });
        }
        if ac {
            self.tag(ia, ib, "tag", sa);
        }
        if bc {
            self.tag(ib, ia, "tag", sb);
        }
    }
    /// Room.blast for a Rolling Bomb: gone, and every other ball near thrown away from the holder
    fn blast(&mut self, i: usize) {
        let h = self.players[i].h;
        let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
        if self.players[i].pu[PU_FREEZE] > self.tick {
            // (Freeze Bomb: the enemies near are frozen solid instead of pushed)
            self.players[i].pu[PU_FREEZE] = 0;
            let id = self.players[i].id;
            self.events.push(Event::Freeze { id, x, y });
            self.events.push(Event::PuEnd { id, kind: PU_FREEZE });
            let team = self.players[i].team;
            for k in 0..self.players.len() {
                let p = &self.players[k];
                // (only balls on the bomb's floor: layers.rs)
                // (nor a ball in a cannon, cannon.rs)
                if !p.alive || p.team == team || p.team == 0 || self.airborne(k) || !self.floors_meet(i, k) || p.pw.cn.can != 0 {
                    continue;
                }
                let b = self.sim.body(p.h);
                if (b.px - x) * (b.px - x) + (b.py - y) * (b.py - y) > POWER_FREEZE_RADIUS * POWER_FREEZE_RADIUS {
                    continue;
                }
                let h = p.h;
                self.players[k].frozen = self.players[k].frozen.max(POWER_FREEZE_TICKS);
                self.sim.set_velocity(h, 0.0, 0.0);
                self.sim.set_angular_velocity(h, 0.0);
            }
            return;
        }
        if self.players[i].pu[PU_SHOCK] > self.tick {
            // (Shock: the enemies near are paralyzed instead of pushed)
            self.players[i].pu[PU_SHOCK] = 0;
            let hit = self.area(i, x, y, POWER_SHOCK_RADIUS, true);
            let id = self.players[i].id;
            self.events.push(Event::Area { kind: "shock", id, x, y, hit });
            self.events.push(Event::PuEnd { id, kind: PU_SHOCK });
            return;
        }
        self.blast_rolling(i);
    }
    /// the Rolling Bomb itself goes off (blast's last case; a spike or a black hole fires it alone: bombsave.rs)
    fn blast_rolling(&mut self, i: usize) {
        let h = self.players[i].h;
        let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
        self.players[i].pu[PU_BLAST] = 0;
        let id = self.players[i].id;
        self.events.push(Event::Blast { id, x, y });
        self.events.push(Event::PuEnd { id, kind: PU_BLAST });
        // (every other ball near, teammates and enemies alike, as a map bomb does; the holder keeps its line; on its floor)
        let (r, k) = (self.phys.blast_radius, self.phys.blast_impulse);
        self.blast_on(self.floor_of(i) as i32);
        self.launch = launchjump::Launch::Blast;
        self.explode_but(x, y, r, k, Some(i));
        self.launch = launchjump::Launch::None;
        self.blast_on(-1);
    }
    /// physics.ts dash: up to dashSpeed more the aimed way, never past top speed plus dashSpeed that way
    fn dash(&mut self, i: usize, keys: u32) {
        let h = self.players[i].h;
        let (vx, vy) = (self.sim.body(h).vx, self.sim.body(h).vy);
        let mut ux = (if keys & 8 != 0 { 1.0 } else { 0.0 }) - (if keys & 4 != 0 { 1.0 } else { 0.0 });
        let mut uy = (if keys & 2 != 0 { 1.0 } else { 0.0 }) - (if keys & 1 != 0 { 1.0 } else { 0.0 });
        if ux == 0.0 && uy == 0.0 {
            ux = vx;
            uy = vy;
        }
        let l = js_hypot(ux, uy);
        if l < 0.2 {
            return;
        }
        let (ux, uy) = (ux / l, uy / l);
        let along = vx * ux + vy * uy;
        let add = 0f64.max(POWER_DASH_SPEED.min(self.max_speed + POWER_DASH_SPEED - along));
        self.sim.set_velocity(h, vx + ux * add, vy + uy * add);
        self.players[i].dash -= 1;
        self.players[i].dash_cd = POWER_DASH_COOLDOWN;
    }
    fn cell_of(&self, x: f64, y: f64) -> i64 {
        y.floor() as i64 * self.w as i64 + x.floor() as i64
    }
    /// physics.ts wetAt: oil on this cell, laid by `tick` and not yet dry (slick: a dropped slick only; team: oil its
    /// own team laid never counts for it)
    fn wet_at(&self, k: i64, slick: bool, team: Option<u8>, tick: u32) -> bool {
        let Some(&(until, _, tr, t)) = self.oil.get(&k) else { return false };
        !(slick && tr) && !(team.is_some() && t != 0 && Some(t) == team) && until > tick && tick + if tr { POWER_TRAIL_TICKS } else { POWER_OIL_TICKS } >= until
    }
    /// physics.ts layOil: this tick's drops, every floor tile whose centre is within oilRadius, wet for oilTicks
    fn lay_oil(&mut self) {
        let drops = std::mem::take(&mut self.drops);
        let (r, until) = (POWER_OIL_RADIUS, self.tick + POWER_OIL_TICKS);
        for (x, y, id, team) in drops {
            for cy in (y - r).floor() as i64..=(y + r).floor() as i64 {
                for cx in (x - r).floor() as i64..=(x + r).floor() as i64 {
                    if cx < 0 || cy < 0 || cx >= self.w as i64 || cy >= self.h as i64 {
                        continue;
                    }
                    let (dx, dy) = (cx as f64 + 0.5 - x, cy as f64 + 0.5 - y);
                    // (oil floats off water: no slick on it, water.rs)
                    if dx * dx + dy * dy > r * r || self.solid_char(cx, cy) || self.water_depth_at(cx as f64 + 0.5, cy as f64 + 0.5).is_some() {
                        continue;
                    }
                    self.oil.insert(cy * self.w as i64 + cx, (until, id, false, team));
                    self.events.push(Event::Oil { id, x: cx, y: cy, until, tr: false, t: team });
                }
            }
        }
    }
    /// map.ts isSolidChar (walls of every material)
    fn solid_char(&self, cx: i64, cy: i64) -> bool {
        self.grid.get(cy as usize).and_then(|r| r.get(cx as usize)).map_or(true, |&c| crate::mapgrid::is_solid(c))
    }
    /// physics.ts oilyTick: on another team's slick the ball is oily, full; off one it dries a step every oilyStep
    /// ticks; while oily it oils the floor tile under it that has no wet oil, for trailTicks, sparing its enemies
    fn oily_tick(&mut self, k: usize) {
        let t = self.tick;
        let (h, team, id) = (self.players[k].h, self.players[k].team, self.players[k].id);
        let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
        let cell = self.cell_of(x, y);
        // (water washes the oil off a ball, water.rs)
        // (never in a cannon: cannon.rs; nor up in the air, physics.ts powerTicks' onFloor: a ball over oil in the air
        // neither picks it up nor lays a track, rust-pads-1)
        let canned = self.in_cannon(k);
        let floor = !canned && !self.airborne(k);
        if self.players[k].oily > 0 && floor && self.water_depth_at(x, y).is_some() {
            self.players[k].oily = 0;
        }
        if !self.oil.is_empty() && floor && self.wet_at(cell, true, Some(team), t) {
            self.players[k].oily = POWER_OILY_STEPS;
        } else if self.players[k].oily > 0 && t % POWER_OILY_STEP == 0 {
            self.players[k].oily -= 1;
        }
        if self.players[k].oily == 0 || !floor {
            return;
        }
        let (cx, cy) = (x.floor() as i64, y.floor() as i64);
        if cx < 0 || cy < 0 || cx >= self.w as i64 || cy >= self.h as i64 || self.solid_char(cx, cy) || self.wet_at(cell, false, None, t) {
            return;
        }
        let until = t + POWER_TRAIL_TICKS;
        let other = if team == 1 { 2 } else if team == 2 { 1 } else { 0 };
        self.oil.insert(cell, (until, id, true, other));
        self.events.push(Event::Oil { id, x: cx, y: cy, until, tr: true, t: other });
    }
    /// Room.dropSitter: a block where sitterSpot puts it, the oldest of the dropper's three going
    fn drop_sitter(&mut self, i: usize) {
        if self.players[i].sit == 0 {
            return;
        }
        let h = self.players[i].h;
        let (x, y, vx, vy) = { let b = self.sim.body(h); (b.px, b.py, b.vx, b.vy) };
        // (on the ball's own layer: layers.rs)
        let l = self.floor_of(i);
        let Some((sx, sy)) = self.sitter_spot(x, y, vx, vy, self.players[i].keys, self.radius_of(i), l) else { return };
        let (id, team) = (self.players[i].id, self.players[i].team);
        self.sit_n += 1;
        // (withSitter: a dropper with three out loses the oldest)
        let mine: Vec<u32> = self.sitters.iter().filter(|o| o.id == id).map(|o| o.n).collect();
        let drop: Vec<u32> = if mine.len() >= SITTER_MOST { mine[..mine.len() - SITTER_MOST + 1].to_vec() } else { vec![] };
        let mut list: Vec<Sitter> = self.sitters.iter().filter(|o| !drop.contains(&o.n)).cloned().collect();
        list.push(Sitter { n: self.sit_n, id, team, x: sx, y: sy, die: self.tick + SITTER_LIFE, h: -1, sh: -1, l });
        self.set_sitters(list);
        self.players[i].sit -= 1;
        self.events.push(Event::Sitter { id, x: sx, y: sy });
    }
    /// sitter.ts setSitters: exactly these blocks (the gone ones' bodies destroyed, in the order they were made; the
    /// new ones' made)
    fn set_sitters(&mut self, list: Vec<Sitter>) {
        let keep: Vec<u32> = list.iter().map(|s| s.n).collect();
        for s in self.sitters.clone() {
            if !keep.contains(&s.n) {
                self.sim.destroy_static(s.h, s.sh);
                self.sitter_floor(s.sh, None);
            }
        }
        let mut out = vec![];
        for mut s in list {
            if s.h < 0 {
                // (PHYS's restitution, sitter.ts, whatever the rules; a body of kind wall, the next setRules retunes it: bounce.rs)
                let rest = self.next.base["phys"]["wallRestitution"].as_f64().unwrap_or(self.phys.wall_restitution);
                let (h, sh) = self.sim.add_static_box(s.x, s.y, SITTER_HALF, self.phys.wall_friction, rest);
                self.sim.retune.push(sh);
                s.h = h;
                s.sh = sh;
                // (solid only on its own layer: layers.rs)
                self.sitter_floor(sh, Some(s.l));
            }
            out.push(s);
        }
        self.sitters = out;
    }
    /// sitter.ts sitterFits: inside the map, off every wall, the other blocks and the flags
    fn sitter_fits(&self, x: f64, y: f64, l: u8) -> bool {
        let h = SITTER_HALF - 0.02;
        if x - h < 0.0 || y - h < 0.0 || x + h > self.w as f64 || y + h > self.h as f64 {
            return false;
        }
        // (layer l's tiles, blocks and flags: layers.rs)
        let grid = self.grid_on(l);
        for cy in (y - h).floor() as i64..=(y + h).floor() as i64 {
            for cx in (x - h).floor() as i64..=(x + h).floor() as i64 {
                match grid.get(cy as usize).and_then(|r| r.get(cx as usize)) {
                    None => return false,
                    Some(&c) if crate::mapgrid::is_solid(c) || matches!(c, '7' | '9' | '1' | '3') => return false,
                    _ => {}
                }
            }
        }
        for o in &self.sitters {
            if o.l == l && (o.x - x).abs() < SITTER_HALF * 2.0 && (o.y - y).abs() < SITTER_HALF * 2.0 {
                return false;
            }
        }
        for f in &self.flags {
            if self.feats[f.fi as usize].layer == l && box_gap(x, y, self.feats[f.fi as usize].cx, self.feats[f.fi as usize].cy) < self.flag_radius {
                return false;
            }
        }
        true
    }
    /// sitter.ts sitterSpot: a button within reach the block can cover without touching the ball, else just behind
    /// the ball (against its rolling, else its keys, else below), then either side, then ahead
    #[allow(clippy::too_many_arguments)]
    fn sitter_spot(&self, x: f64, y: f64, vx: f64, vy: f64, keys: u32, r: f64, l: u8) -> Option<(f64, f64)> {
        let reach = r + SITTER_HALF * 2.0 + 0.5;
        let mut best: Option<(f64, f64)> = None;
        let mut bd = f64::INFINITY;
        for f in &self.feats {
            if f.kind != FeatKind::Button || f.layer != l {
                continue;
            }
            let d = js_hypot(f.cx - x, f.cy - y);
            if d > reach || d >= bd || box_gap(f.cx, f.cy, x, y) < r + 0.02 {
                continue;
            }
            if !self.sitter_fits(f.cx, f.cy, l) {
                continue;
            }
            best = Some((f.cx, f.cy));
            bd = d;
        }
        if best.is_some() {
            return best;
        }
        let (mut ux, mut uy) = (0.0, 0.0);
        let sp = js_hypot(vx, vy);
        if sp > 0.5 {
            ux = -vx / sp;
            uy = -vy / sp;
        } else {
            let kx = (if keys & 8 != 0 { 1.0 } else { 0.0 }) - (if keys & 4 != 0 { 1.0 } else { 0.0 });
            let ky = (if keys & 2 != 0 { 1.0 } else { 0.0 }) - (if keys & 1 != 0 { 1.0 } else { 0.0 });
            let kl = js_hypot(kx, ky);
            if kl != 0.0 {
                ux = -kx / kl;
                uy = -ky / kl;
            } else {
                uy = 1.0;
            }
        }
        for (ax, ay) in [(ux, uy), (-uy, ux), (uy, -ux), (-ux, -uy)] {
            let off = r + SITTER_GAP + SITTER_HALF * (ax.abs() + ay.abs());
            let (sx, sy) = (x + ax * off, y + ay * off);
            if box_gap(sx, sy, x, y) < r + 0.01 {
                continue;
            }
            if self.sitter_fits(sx, sy, l) {
                return Some((sx, sy));
            }
        }
        None
    }
    /// physics.ts grapplePress: let go of the hook out (a short rest), or fire one the way the keys press (else the
    /// way it rolls) up to 8 tiles; a miss keeps the charge
    fn grapple_press(&mut self, i: usize, keys: u32) {
        if self.players[i].hook.is_some() {
            self.players[i].hook = None;
            self.players[i].dash_cd = GRAPPLE_COOLDOWN;
            return;
        }
        if self.players[i].grapple == 0 || self.players[i].dash_cd > 0 {
            return;
        }
        let h = self.players[i].h;
        let (qx, qy, vx, vy) = { let b = self.sim.body(h); (b.px, b.py, b.vx, b.vy) };
        let mut ux = (if keys & 8 != 0 { 1.0 } else { 0.0 }) - (if keys & 4 != 0 { 1.0 } else { 0.0 });
        let mut uy = (if keys & 2 != 0 { 1.0 } else { 0.0 }) - (if keys & 1 != 0 { 1.0 } else { 0.0 });
        if ux == 0.0 && uy == 0.0 {
            ux = vx;
            uy = vy;
        }
        let l = js_hypot(ux, uy);
        if l < 0.2 {
            return;
        }
        let (ux, uy) = (ux / l, uy / l);
        // (the walls of the ball's own floor: layers.rs)
        self.ray_floor(i);
        // (a crate holds a hook too: contraptions.rs)
        let hit = self.sim.hook_cast_props(qx, qy, qx + ux * GRAPPLE_RANGE, qy + uy * GRAPPLE_RANGE);
        let Some((hx, hy, on_crate)) = hit else { return };
        // (the extras' tick at the input: the last step's)
        let tick = self.tick - 1;
        self.players[i].hook = Some((hx, hy, GRAPPLE_MIN_LEN.max(js_hypot(hx - qx, hy - qy)), tick + 1 + GRAPPLE_LIFE));
        if let Some(ci) = on_crate {
            self.ct_hook_caught(i, ci, hx, hy);
        }
        self.players[i].grapple -= 1;
        // (everyone hears of a hook that caught at the tick's hookSync, if it still holds then: powers.rs hook_sync)
    }
    /// physics.ts hookPull: the tether's rope with a fixed far end, slack to its length less 0.6, then a damped spring
    fn hook_pull(&mut self, k: usize, hx: f64, hy: f64, len: f64) {
        let h = self.players[k].h;
        let (qx, qy, vx, vy) = { let b = self.sim.body(h); (b.px, b.py, b.vx, b.vy) };
        let (dx, dy) = (hx - qx, hy - qy);
        let d = js_hypot(dx, dy);
        let rest = len - GRAPPLE_SLACK;
        if d <= rest || d < 1e-6 {
            return;
        }
        let (nx, ny) = (dx / d, dy / d);
        let apart = -(vx * nx + vy * ny);
        // (physics.ts ropeDv)
        let mut dv = (TETHER_SPRING * (d.min(len) - rest) + TETHER_DAMPING * apart) * sim::DT;
        let most = if d < len { (len - d) / sim::DT } else { -(TETHER_REEL.min((d - len) * TETHER_BIAS)) };
        if apart - dv > most {
            dv = apart - most;
        }
        if dv > 0.0 {
            self.sim.set_velocity(h, vx + nx * dv, vy + ny * dv);
        }
    }
    /// Room.slowMo: the enemies near are slowed; one charge
    fn slow_mo(&mut self, i: usize) {
        let h = self.players[i].h;
        let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
        self.players[i].pu[PU_SLOWMO] = 0;
        let hit = self.area(i, x, y, POWER_SLOW_RADIUS, false);
        let id = self.players[i].id;
        self.events.push(Event::Area { kind: "slowmo", id, x, y, hit });
        self.events.push(Event::PuEnd { id, kind: PU_SLOWMO });
    }
    /// physics.ts shockAround / slowAround: every live ball of another team within the radius (in the world's body
    /// list: the newest body first) paralyzed (stun) or slowed; their ids
    fn area(&mut self, i: usize, x: f64, y: f64, r: f64, stun: bool) -> Vec<u8> {
        let team = self.players[i].team;
        let mut order: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].h >= 0).collect();
        order.sort_by(|a, b| self.players[*b].born.cmp(&self.players[*a].born));
        let mut hit = vec![];
        for k in order {
            let p = &self.players[k];
            // (only balls on its floor: layers.rs)
            // (nor a ball in a cannon, cannon.rs)
            if !p.alive || p.team == team || p.team == 0 || self.airborne(k) || !self.floors_meet(i, k) || p.pw.cn.can != 0 {
                continue;
            }
            let b = self.sim.body(p.h);
            if (b.px - x) * (b.px - x) + (b.py - y) * (b.py - y) > r * r {
                continue;
            }
            let id = p.id;
            if stun {
                self.players[k].stun = self.players[k].stun.max(POWER_SHOCK_TICKS);
            } else {
                self.players[k].slow = self.players[k].slow.max(POWER_SLOW_TICKS);
            }
            hit.push(id);
        }
        hit
    }
    /// Room.hasBomb: a Rolling Bomb, a Freeze Bomb or a Shock
    fn has_bomb(&self, i: usize) -> bool {
        let (p, t) = (&self.players[i], self.tick);
        p.pu[PU_BLAST] > t || p.pu[PU_FREEZE] > t || p.pu[PU_SHOCK] > t
    }
    /// powers.ts: the action code of the Space powerup picked up first (spaceOrder), 0 none
    fn act(&self, i: usize) -> u32 {
        // (the page's predictor: what the page says Space does, predict.rs)
        if self.pred.is_some() {
            return self.players[i].pw.act;
        }
        let (p, t) = (&self.players[i], self.tick);
        let mut best: Option<(u32, u32)> = None;
        for (&ix, &act) in SPACE_IX.iter().zip(SPACE_ACT.iter()) {
            if p.pu[ix] > t && best.map_or(true, |(at, _)| p.pu_at[ix] < at) {
                best = Some((p.pu_at[ix], act));
            }
        }
        best.map_or(0, |(_, act)| act)
    }
    fn tag(&mut self, v: usize, by: usize, cause: &'static str, saved: bool) {
        // (a neutral map ball pops nobody, spares.rs)
        if self.shielded(&self.players[v]) || saved || self.neutral_ball(by) {
            return;
        }
        // (Bodyguards: a carrier's guard pops instead, once, teammech.rs)
        if self.players[v].carrying >= 0 && self.guard_save(v, by) {
            return;
        }
        let carried = self.players[v].carrying >= 0;
        self.pop(v, Some(by), cause, None);
        if !self.players[v].alive && self.players[by].alive && !self.flying(by) {
            // (TagBalls: the popper's poost, not off a carrier, whose pop shoved everyone near: physset.rs)
            if self.phys.pop_all {
                let s = if carried && cause == "tag" { self.tag_shove_scale(by, v) } else { 1.0 };
                self.poost_tag_order(by, v, s);
            } else if !carried {
                self.poost_off(by, v);
            }
        }
    }
    /// Room.nearCap: a capture the flag carrier within SAVE_TILES (3) of their own flag's spot
    fn near_cap(&self, i: usize) -> bool {
        let p = &self.players[i];
        if self.nf || p.h < 0 {
            return false;
        }
        let Some(home) = self.feats.iter().find(|f| f.kind == FeatKind::Flag && f.team == p.team) else { return false };
        let b = self.sim.body(p.h);
        (b.px - home.cx).hypot(b.py - home.cy) <= 3.0
    }
    /// savedGame.ts capWouldDecide: one more capture for `team` would end or decide the game (two teams, no hold time)
    fn cap_would_decide(&self, team: u8) -> bool {
        if self.hold_win() != 0 {
            return false;
        }
        if self.phase == PHASE_OVERTIME {
            return true;
        }
        if self.phase != PHASE_PLAYING || !(team == 1 || team == 2) {
            return false;
        }
        let k = (team - 1) as usize;
        let (mine, best) = (self.score[k] as i64 + 1, self.score[1 - k] as i64);
        if self.cap_limit > 0 && mine >= self.cap_limit as i64 {
            return true;
        }
        if self.mercy > 0 && mine - best >= self.mercy as i64 {
            return true;
        }
        let left = if self.phase_ends > 0 { self.phase_ends as i64 - self.tick as i64 } else { 0 };
        left > 0 && left <= 30 * 60 && mine >= best
    }
    /// Room.pop for a tag: out until the respawn, the spot picked now and shown, Classic's shove for every ball near,
    /// the flag back home
    fn pop(&mut self, i: usize, by: Option<usize>, cause: &'static str, at: Option<(f64, f64)>) {
        if !self.players[i].alive {
            return;
        }
        // (a sandbox's "can't pop": nothing pops them, leaving still does; sandbox.rs)
        if cause != "leave" && self.sandbox_safe(i) {
            return;
        }
        self.players[i].alive = false;
        // (its layer, before the pop resets it: its shove pushes only that layer's balls, layers.rs)
        let pop_floor = self.floor_of(i);
        // (ItemKeeper.popped: the item is lost, items.rs)
        self.items_lose(i);
        // (resetPower: a fresh BallPower, so the action key's last state is forgotten)
        self.players[i].action = false;
        self.players[i].stun = 0;
        self.players[i].slow = 0;
        self.players[i].frozen = 0;
        self.players[i].dash_cd = 0;
        self.players[i].oily = 0;
        self.players[i].hook = None;
        self.players[i].hz.lock = 0;
        // (the gravity powers, gravity.rs; leaving, Jet Burst's charges too)
        self.players[i].gj.gp = 0;
        self.players[i].gj.pounding = 0;
        self.players[i].gj.track = 0;
        if cause == "leave" {
            self.players[i].gj.jet = 0;
        }
        // (a ball with no body, as an old map's neutral ball leaving at a map change: room.ts pop's body steps are
        // skipped, spares.rs)
        let hb = self.players[i].h >= 0;
        // (and its power: normal size, mass and bounce, no fields; Heavy's ticks kept unless it leaves, powers.rs)
        if hb {
            self.reset_power(i, cause != "leave");
        } else {
            self.players[i].pw.seen_by.clear();
        }
        if hb && self.players[i].iced {
            self.reset_mass(i);
        }
        // stopped where it first touched, so it never shows inside what popped it
        if let Some((x, y)) = at.filter(|_| hb) {
            let h = self.players[i].h;
            self.sim.set_transform(h, x, y, 0.0);
        }
        if hb {
            self.land(i);
        }
        // (overtime: each pop makes the respawn 3 s longer)
        let mut ot_penalty = 0;
        if self.phase == PHASE_OVERTIME && self.players[i].team != 0 && self.ot_rule("otRespawn") {
            self.players[i].ot_pops += 1;
            ot_penalty = self.players[i].ot_pops * OT_RESPAWN_STEP * 60;
            // (chat tells them the new time)
            if self.players[i].bot.is_none() {
                let (id, secs) = (self.players[i].id, js_round((self.phys.respawn_ticks + ot_penalty) as f64 / 60.0));
                self.tell(id, &format!("Respawn is now {secs} s."));
            }
        }
        self.players[i].respawn_at = self.tick + self.phys.respawn_ticks + ot_penalty;
        // (a checkpoint picked while popped is for one respawn, cps.rs)
        self.players[i].gj.cp_choice = None;
        self.players[i].spawn_choice = None;
        let at = self.pick_spawn(i);
        self.players[i].next_spawn = at;
        self.players[i].spawn_shown = false;
        let h = self.players[i].h;
        if hb {
            self.sim.set_active(h, false);
            // (a ball popped in the air: out of the engine's air, the floor's again, j3_release)
            self.j3_release(h);
        }
        let id = self.players[i].id;
        // (leaving, or Eggball's huddle: every powerup ends (clearPowerups) and the charges go (resetPower))
        if cause == "leave" {
            let t = self.tick;
            for k in 0..POWERUPS.len() {
                if self.players[i].pu[k] > t {
                    self.events.push(Event::PuEnd { id, kind: k });
                }
            }
            let p = &mut self.players[i];
            p.pu = [0; 29];
            p.pu_at = [0; 29];
            p.dash = 0;
            p.oil = 0;
            p.sit = 0;
            p.grapple = 0;
        }
        let by_id = by.map(|b| self.players[b].id);
        let counting = self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME;
        if counting && cause != "leave" {
            self.players[i].ext.stats.pops += 1;
            if let Some(b) = by {
                self.players[b].ext.stats.tags += 1;
                if self.players[i].bot.is_some() {
                    self.players[b].ext.rec.bot_tags += 1;
                }
            }
            if self.players[i].carrying < 0 && self.sandbox.is_none() {
                self.st_popped(i, by);
            }
        }
        self.events.push(Event::Pop { id, by: by_id, cause });
        // (Eggball: the holder's egg goes to the tackler, or falls: egg.rs)
        self.egg_on_pop(i, cause, by);
        self.mini_on_pop(i, cause, by);
        // (Knockout: out of the round, knock.rs)
        self.knock_on_pop(i, cause);
        // (Lives: a pop in a live game costs one, lives.rs)
        if cause != "leave" && counting && self.sandbox.is_none() {
            self.lives_popped(i);
        }
        if let Some((x, y)) = at {
            if self.phase != PHASE_ENDED && self.trails_may_respawn() && self.knock_may_respawn() && self.mini_may_respawn(i) && self.lives_may_respawn(i) {
                let at = if ot_penalty > 0 { Some(self.players[i].respawn_at) } else { None };
                self.events.push(Event::SpawnAt { id, x, y, l: self.spot_l(i), at, why: None });
            }
        }
        // (Classic: every pop shoves the balls near it, but a ball leaving the game)
        let (cx, cy) = if hb { (self.sim.body(h).px, self.sim.body(h).py) } else { (0.0, 0.0) };
        // (a carrier tag: the tagger's own share of the shove by how fast they met, tag_shove_scale)
        let tagger = if cause == "tag" && self.players[i].carrying >= 0 { by.filter(|&b| b != i).map(|b| (b, self.tag_shove_scale(b, i))) } else { None };
        if cause != "leave" && hb && self.phys.pop_all {
            self.blast_on(pop_floor as i32);
            self.explode_scaled(cx, cy, self.phys.pop_radius, self.phys.pop_impulse, None, tagger);
            self.blast_on(-1);
        }
        if self.players[i].carrying >= 0 {
            let fl = self.players[i].carrying;
            // (popped out of a showboat by an enemy: SHOWBOAT DENIED)
            if cause != "leave" && self.sandbox.is_none() {
                self.sb_popped(i, fl, by);
            }
            self.players[i].carrying = -1;
            // (Neutral flag: whoever pops the carrier takes it)
            let ft = self.feats[fl as usize].team;
            if counting {
                self.players[i].ext.stats.drops += 1;
                let ret = by.map_or(false, |b| ft == self.players[b].team);
                if self.sandbox.is_none() {
                    self.st_dropped(i, fl, by, cause == "leave", ret);
                }
            }
            // (TagBalls: popping a carrier lets off the shove where they popped, physset.rs)
            if cause != "leave" && hb && !self.phys.pop_all {
                self.blast_on(pop_floor as i32);
                self.explode_scaled(cx, cy, self.phys.pop_radius, self.phys.pop_impulse, None, tagger);
                self.blast_on(-1);
            }
            if let Some(b) = by.filter(|&b| ft == 0 && cause == "tag" && self.players[b].alive && self.players[b].carrying < 0) {
                let bid = self.players[b].id;
                self.players[b].carrying = fl;
                self.players[b].shield_until = self.tick + self.grab_shield;
                if let Some(c) = self.carrier.iter_mut().find(|c| c.0 == fl) {
                    c.1 = bid;
                }
                if counting {
                    self.players[b].ext.stats.grabs += 1;
                    if self.sandbox.is_none() {
                        self.st_grabbed(b, fl);
                    }
                }
                self.events.push(Event::Grab { id: bid, flag: fl });
                self.overtime_juke(b);
            } else {
                if let Some(b) = by.filter(|&b| counting && ft == self.players[b].team) {
                    self.players[b].ext.stats.returns += 1;
                    // (a save: a person popped the carrier a few tiles from capping, and that capture would have ended or
                    // decided the game: shared/savedGame.ts)
                    if cause == "tag" && self.near_cap(i) && self.players[b].bot.is_none() && self.cap_would_decide(self.players[i].team) {
                        let text = format!("{} saved the game.", self.players[b].name);
                        self.system(&text, None);
                    }
                }
                self.carrier.retain(|c| c.0 != fl);
                self.events.push(Event::Ret { flag: fl, by: by_id });
            }
        }
    }
    /// air.ts land for a ball on the ground: its collision category back, and its drag (the calls the room makes)
    fn land(&mut self, i: usize) {
        let p = &self.players[i];
        unsafe {
            // (every part of a shaped ball, and its own angular drag: shapes.rs)
            for s in self.sim.ball_shapes(p.h, p.shape) {
                crate::tb2::tb_shape_set_filter(s, p.cat, p.mask, p.group);
            }
            crate::tb2::tb_body_set_damping(p.h, self.phys.damping as f32, self.ball_ang_damping(p.h) as f32);
        }
        self.sim.bodies[p.h as usize].damping = self.phys.damping;
        // (and its height: z and the climb 0, air.rs)
        let h = p.h;
        self.air_land(h);
    }
    /// Room.explode: every live ball within radius pushed straight away, falling off to nothing at the edge
    fn explode(&mut self, x: f64, y: f64, radius: f64, strength: f64) {
        self.explode_but(x, y, radius, strength, None);
    }
    /// Room.explode with `affects`: every ball but one (a portal's shove leaves out the ball coming through)
    /// portal-shove-4 (RoomInfo.ps, session.rs): this room shoves the balls near a portal's exit (the Classic set,
    /// base.rs PHYS_CLASSIC: 4 tiles, 5.5 since portal-shove-4; 1.5 tiles, 5.44 before) and has a portal to shove from,
    /// so the page predicts the room's shove instead of the one a room before it played
    pub(crate) fn portal_shove_room(&self) -> bool {
        self.phys.portal_shove_radius > 0.0 && self.feats.iter().any(|f| f.kind == FeatKind::Portal)
    }
    /// bomb-reach-5 (RoomInfo.br, session.rs): this game gives the Rolling Bomb, whose push reaches phys.blastRadius (5
    /// tiles since bomb-reach-5, constants.ts ROLLING_BOMB_RADIUS; 4.25 before), so the page predicts the room's reach
    /// instead of the one a room before it played. The Bomb item keeps its own reach (items.rs ITEM_BOMB_RADIUS)
    pub(crate) fn rolling_bomb_room(&self) -> bool {
        self.pu_kinds.contains(&PU_BLAST)
    }
    fn explode_but(&mut self, x: f64, y: f64, radius: f64, strength: f64, but: Option<usize>) {
        self.explode_scaled(x, y, radius, strength, but, None);
    }
    /// explode_but with one ball's push scaled (`scale`: that ball and its share; a carrier tag's tagger, pop)
    fn explode_scaled(&mut self, x: f64, y: f64, radius: f64, strength: f64, but: Option<usize>, scale: Option<(usize, f64)>) {
        for o in 0..self.players.len() {
            if Some(o) != but {
                let k = match scale { Some((b, s)) if b == o => strength * s, _ => strength };
                self.explode_one(o, x, y, radius, k);
            }
        }
        // (a ball pit's balls fly too, pit.rs; and metal props budge: contraptions.rs ctBlast)
        // (on the ground, the pit's floor: Room.explode's `floor <= 0`)
        if self.blast_floor() <= 0 {
            self.pit_blast(x, y, radius, strength);
        }
        // (on the blast's floor, a multi-layer map's: layers.rs)
        self.ct_blast(x, y, radius, strength, self.blast_floor());
    }
    /// one ball's push from Room.explode
    fn explode_one(&mut self, o: usize, x: f64, y: f64, radius: f64, strength: f64) {
        {
            // (a ball frozen solid doesn't budge; one on another floor isn't reached: layers.rs)
            if !self.players[o].alive || self.players[o].frozen > 0 || self.flying(o) || !self.blast_reaches(o) {
                return;
            }
            let h = self.players[o].h;
            let b = self.sim.body(h);
            let (dx, dy) = (b.px - x, b.py - y);
            let d = js_hypot(dx, dy);
            if d > radius {
                return;
            }
            let k = strength * (1.0 - d / radius);
            let nx = if d > 1e-4 { dx / d } else { 0.0 };
            let ny = if d > 1e-4 { dy / d } else { -1.0 };
            let (vx, vy) = (b.vx, b.vy);
            self.sim.set_velocity(h, vx + nx * k, vy + ny * k);
            // (launch-jump: a bomb's blast up gives the jumps back, launchjump.rs)
            match self.launch {
                launchjump::Launch::None => {}
                launchjump::Launch::Blast => self.launch_jump(o, ny, None),
                launchjump::Launch::Bomb(fi) => {
                    let (cx, cy, tr) = (self.feats[fi].cx, self.feats[fi].cy, self.phys.bomb_trigger);
                    self.launch_jump(o, ny, Some((cx, cy, tr)));
                }
            }
            // (a big blast snaps a Grapple rope, abilities.rs)
            self.ab_knock(o, k);
        }
    }
    pub(crate) fn tag_shove_scale(&self, by: usize, v: usize) -> f64 {
        // (Classic: its own floor, fitted to the measured classic tags)
        let min = if self.phys.pop_all { TAG_SHOVE_MIN_CLASSIC } else { TAG_SHOVE_MIN };
        if min >= 1.0 {
            return 1.0;
        }
        let (hp, hv) = (self.players[by].h, self.players[v].h);
        // (begun in this tick's step; a test room's sub-steps, tickrate.rs: in any of them. step0 is steps where a
        // tick is one step, so `now` is that one step)
        let n = self.sim.step0;
        let (Some(a), Some(b)) = (self.touch_vel.get(&hp), self.touch_vel.get(&hv)) else { return 1.0 };
        let (ex, ey) = (b.4 - a.4, b.5 - a.5);
        let e = js_hypot(ex, ey);
        let now = n..=self.sim.steps;
        if !now.contains(&a.0) || !now.contains(&b.0) || e < 1e-4 {
            return 1.0;
        }
        let closing = ((a.1 - b.1) * ex + (a.2 - b.2) * ey) / e;
        min + (1.0 - min) * (closing / TAG_SHOVE_FULL).clamp(0.0, 1.0)
    }
    fn touch_pairs_note(&mut self, began: &[(i32, (u64, f64, f64, f64, f64, f64))]) {
        for w in began.chunks_exact(2) {
            let ((hi, a), (hj, b)) = (w[0], w[1]);
            if hi == hj || !self.players.iter().any(|p| p.h == hi) || !self.players.iter().any(|p| p.h == hj) {
                continue;
            }
            let (k, v) = if hi < hj { ((hi, hj), [a, b]) } else { ((hj, hi), [b, a]) };
            self.touch_pair.insert(k, v);
        }
    }
    /// tag-met: a pair's meeting is forgotten once the two come apart (centres past their radii + TAG_MET_GAP) or either
    /// ball is gone or out of play (the page reads the predictor's, kept by this same code)
    fn touch_pairs_keep(&mut self) {
        let mut pairs = std::mem::take(&mut self.touch_pair);
        pairs.retain(|&(hi, hj), _| {
            let (Some(i), Some(j)) = (self.players.iter().position(|p| p.h == hi), self.players.iter().position(|p| p.h == hj)) else { return false };
            let (a, b) = (self.sim.body(hi), self.sim.body(hj));
            a.active && b.active && js_hypot(a.px - b.px, a.py - b.py) <= self.radius_of(i) + self.radius_of(j) + TAG_MET_GAP
        });
        self.touch_pair = pairs;
    }
    /// tag-met: the two balls' notes as they met (the popper's first), when the rule is on and they have not come apart
    pub(crate) fn touch_met(&self, hp: i32, hv: i32) -> Option<((u64, f64, f64, f64, f64, f64), (u64, f64, f64, f64, f64, f64))> {
        if !self.tag_met {
            return None;
        }
        let m = self.touch_pair.get(&(hp.min(hv), hp.max(hv)))?;
        Some(if hp < hv { (m[0], m[1]) } else { (m[1], m[0]) })
    }
    fn poost_tag_order(&mut self, by: usize, v: usize, s: f64) {
        // (a popper frozen solid gets no shove; a game's own ball bounce, Knockout's: its bump isn't the plain one)
        if self.players[by].frozen > 0 || self.sim.world_bounce != 0.0 {
            return;
        }
        let (hp, hv) = (self.players[by].h, self.players[v].h);
        let n = self.sim.step0;
        let (Some(a), Some(b)) = (self.touch_vel.get(&hp).copied(), self.touch_vel.get(&hv).copied()) else { return };
        let now = n..=self.sim.steps;
        let (a, b) = if now.contains(&a.0) && now.contains(&b.0) {
            (a, b)
        } else if let Some(m) = self.touch_met(hp, hv) {
            m
        } else {
            return;
        };
        let P = &self.phys;
        let (pp, pv) = (self.sim.body(hp).clone(), self.sim.body(hv).clone());
        let (dx, dy) = (pp.px - pv.px, pp.py - pv.py);
        let d = js_hypot(dx, dy);
        if d < 1e-4 || d >= P.pop_radius {
            return;
        }
        let k = P.pop_impulse * (1.0 - d / P.pop_radius) * s;
        let (ex, ey) = (a.4 - b.4, a.5 - b.5);
        let e0 = js_hypot(ex, ey);
        if e0 < 1e-4 {
            return;
        }
        let (nx, ny) = (ex / e0, ey / e0);
        let (tx, ty) = (-ny, nx);
        let damp = 1.0 / (1.0 + sim::DT * P.damping);
        let damp_w = 1.0 / (1.0 + sim::DT * P.angular_damping);
        let kt = P.pop_impulse * (1.0 - e0 / P.pop_radius).max(0.0) * damp * s;
        let (fa, fb) = (self.sim.shapes[self.players[by].shape as usize].clone().unwrap(), self.sim.shapes[self.players[v].shape as usize].clone().unwrap());
        let rest = fa.restitution.max(fb.restitution);
        let fric = (fa.friction * fb.friction).sqrt();
        let thresh = P.thresh;
        let (ma, mb, ia, ib) = (self.players[by].mass, self.players[v].mass, self.players[by].inertia, self.players[v].inertia);
        if !(ma > 0.0 && mb > 0.0 && ia > 0.0 && ib > 0.0) {
            return;
        }
        let (ra, rb) = (self.radius_of(by), self.radius_of(v));
        let mn = 1.0 / (1.0 / ma + 1.0 / mb);
        let mt = 1.0 / (1.0 / ma + 1.0 / mb + (ra * ra) / ia + (rb * rb) / ib);
        let vn = ((a.1 - b.1) * nx + (a.2 - b.2) * ny) * damp;
        let vt = ((a.1 - b.1) * tx + (a.2 - b.2) * ty) * damp - (a.3 * ra + b.3 * rb) * damp_w;
        let jn = |v: f64| if v < 0.0 { -(1.0 + if v < -thresh { rest } else { 0.0 }) * v * mn } else { 0.0 };
        let jt = |j: f64| (-fric * j).max((fric * j).min(-vt * mt));
        let (jo, jp) = (jn(vn), jn(vn + kt));
        let dn = (jp - jo) / ma;
        let dtt = (jt(jp) - jt(jo)) / ma;
        let (vx, vy) = (pp.vx, pp.vy);
        self.sim.set_velocity(hp, vx + kt * nx - k * dx / d + dn * nx + dtt * tx, vy + kt * ny - k * dy / d + dn * ny + dtt * ty);
        let w = self.sim.body(hp).w;
        self.sim.set_angular_velocity(hp, w - ((jt(jp) - jt(jo)) * ra) / ia);
    }
    /// a wall or corner tile, off the map, or an end zone (zones: an end zone is open floor, Room.spawnClear's `zones`)
    fn solid_at_z(&self, tx: i64, ty: i64, zones: bool, l: u8) -> bool {
        // (layer l's tiles: layers.rs)
        let grid = self.grid_on(l);
        if ty < 0 || tx < 0 || ty as usize >= grid.len() || tx as usize >= grid[ty as usize].len() {
            return true;
        }
        let c = grid[ty as usize][tx as usize];
        // (walls of every material, the diagonal corners and one-way walls (oneway.rs); end zones)
        crate::mapgrid::is_solid(c) || matches!(c, '7' | '9' | '1' | '3') || oneway::dir(c).is_some() || (!zones && matches!(c, '[' | ']'))
    }
    /// Room.spawnClear for a plain map: floor all round
    fn spawn_clear(&self, i: usize, x: f64, y: f64, balls: bool, r: f64) -> bool {
        self.spawn_clear_z(i, x, y, balls, r, false, 0)
    }
    /// (l: the layer, layers.rs; the ground on a map with one)
    #[allow(clippy::too_many_arguments)]
    fn spawn_clear_z(&self, i: usize, x: f64, y: f64, balls: bool, r: f64, zones: bool, l: u8) -> bool {
        let (y0, y1) = ((y - r - 0.1).floor() as i64, (y + r + 0.1).floor() as i64);
        let (x0, x1) = ((x - r - 0.1).floor() as i64, (x + r + 0.1).floor() as i64);
        for ty in y0..=y1 {
            for tx in x0..=x1 {
                if self.solid_at_z(tx, ty, zones, l) {
                    return false;
                }
            }
        }
        // not on or beside a gate, whatever its state (the features in the 3 by 3 cells round it, by the room's flat
        // cell index: one off the left edge reads the row above's last cell, as the TypeScript room's does)
        let (fx, fy) = (x.floor() as i64, y.floor() as i64);
        let by_cell = self.cells_on(l);
        for ty in fy - 1..=fy + 1 {
            for tx in fx - 1..=fx + 1 {
                let idx = ty * self.w as i64 + tx;
                if idx < 0 || idx as usize >= by_cell.len() {
                    continue;
                }
                for &fi in &by_cell[idx as usize] {
                    let f = &self.feats[fi];
                    if f.kind == FeatKind::Spike && spike_touch(x, y, r + 0.35, f.cx, f.cy, self.phys.spike_outer) {
                        return false;
                    }
                    // (a button wall or a timed door too, open or shut: bwalls.rs, doors.rs)
                    if (f.kind == FeatKind::Gate || f.kind == FeatKind::Bwall || f.kind == FeatKind::Door) && gate_touch(x, y, r + 0.2, f.x, f.y, None, self.phys.gate_inset) {
                        return false;
                    }
                    if f.kind == FeatKind::Bumper && (x - f.cx) * (x - f.cx) + (y - f.cy) * (y - f.cy) < (r + self.bumpers.radius + 0.3) * (r + self.bumpers.radius + 0.3) {
                        return false;
                    }
                    // (nor near a white or black hole: holes.rs)
                    if self.hole_block(fi, x, y) {
                        return false;
                    }
                }
            }
        }
        if !balls {
            return true;
        }
        let lim = r * 2.0 + 0.1;
        for (k, o) in self.players.iter().enumerate() {
            if k == i || !o.alive || o.h < 0 || o.pw.fl.floor != l {
                continue;
            }
            let b = self.sim.body(o.h);
            let (dx, dy) = (b.px - x, b.py - y);
            if dx * dx + dy * dy <= lim * lim {
                return false;
            }
        }
        true
    }
    /// Room.pickSpawn for a team's spawn tiles: a spawn clear of balls (weighted, all 1 here), then a whole tile within
    /// its spread that a ball could stand on, clear of balls first
    fn pick_spawn(&mut self, i: usize) -> Option<(f64, f64)> {
        // (a local game's scenario: a person's spot, a practice ball's, scenario.rs; never on a server)
        if self.scenario.is_some() && (self.players[i].bot.is_none() || self.scenario_spawns_bots()) {
            return self.scenario_spawn(i);
        }
        // (the spot's layer, a multi-layer map's: the ground unless a spawn on another layer is picked, layers.rs)
        self.players[i].pw.fl.spot = 0;
        // (a map ball: always its own spot, spares.rs)
        if let Some(at) = self.players[i].ext.home {
            // (on its spot's layer: pickSpawn's [x, y, l])
            self.players[i].pw.fl.spot = self.players[i].ext.home_l;
            return Some(at);
        }
        // (a mode may say where: a racer's last line, race.rs)
        if let Some(at) = self.race_spawn_at(i) {
            return Some(at);
        }
        // (Heavyweights: none while a round is on, else the ball's spot for the round, hw.rs)
        if let Some(at) = self.hw_spawn_at(i) {
            return at;
        }
        // (Builder run: the Builder at a red spawn, the runners at the blue ones or a rescue's safe spot, builder.rs)
        if let Some(at) = self.builder_spawn_at(i) {
            return Some(at);
        }
        // (Bowling: the bowler's lane spot, mini8.rs)
        if let Some(at) = self.bowl_spawn_at(i) {
            return Some(at);
        }
        // (Knockout: any spawn, the one furthest from the others; Sumo: its own mark, knock.rs)
        if let Some(at) = self.knock_spawn_at(i) {
            return at;
        }
        // (Dungeon: the room's start, dungeon.rs)
        if let Some(at) = self.dg_spawn_at(i) {
            return Some(at);
        }
        // (a gravity map: back at your newest checkpoint, cps.rs)
        if let Some(at) = self.checkpoint_spot(i) {
            return Some(at);
        }
        let team = self.players[i].team as usize;
        // (Choose your spawn: the one picked while popped, rules.rs)
        let chosen = self.players[i].spawn_choice.filter(|_| self.spawn_pick_on()).and_then(|fi| self.spawn_fi[team].iter().position(|&x| x == fi));
        // (each option with its layer: layers.rs)
        // (and its weight: MapDef.spawnOpts w, else spawnAll's, else 1)
        let at = |t: usize, k: usize| { let (x, y, r) = self.spawns[t][k]; (x, y, r, self.feats[self.spawn_fi[t][k]].layer, self.spawn_w[t].get(k).copied().unwrap_or(1.0)) };
        let mut options: Vec<(f64, f64, f64, u8, f64)> = match chosen {
            Some(k) => vec![at(team, k)],
            None => (0..self.spawns[team].len()).map(|k| at(team, k)).collect(),
        };
        // (no spawns of its own: its team's flags and home end zones, else every flag)
        if options.is_empty() {
            let hz = self.home_zone_team(team as u8);
            options = self.feats.iter().filter(|f| (f.kind == FeatKind::Flag && f.team as usize == team) || (f.kind == FeatKind::Endzone && f.team == hz)).map(|f| (f.cx, f.cy, self.spawn_spread, f.layer, 1.0)).collect();
        }
        // (a green or gold ball on a map without their spawns: any spawn, fourteams.rs)
        if options.is_empty() && team > 2 {
            options = (1..5).flat_map(|t| (0..self.spawns[t].len()).map(move |k| (t, k))).map(|(t, k)| at(t, k)).collect();
        }
        if options.is_empty() {
            options = self.feats.iter().filter(|f| f.kind == FeatKind::Flag).map(|f| (f.cx, f.cy, self.spawn_spread, f.layer, 1.0)).collect();
        }
        // (Reach the goal maps may have one team's spawns only: everyone starts there, goal.rs)
        if options.is_empty() && self.goal.is_some() {
            let t = match team { 1 => 2, 2 => 1, _ => 0 };
            options = (0..self.spawns[t].len()).map(|k| at(t, k)).collect();
        }
        // (balls on the spot's layer only: layers.rs)
        let balls: Vec<(f64, f64, u8)> = self.players.iter().enumerate().filter(|(k, o)| *k != i && o.alive && o.h >= 0).map(|(_, o)| { let b = self.sim.body(o.h); (b.px, b.py, o.pw.fl.floor) }).collect();
        let lim = self.ball_radius * 2.0 + 0.1;
        let clear = |x: f64, y: f64, l: u8| balls.iter().all(|&(bx, by, bl)| { let (dx, dy) = (bx - x, by - y); bl != l || dx * dx + dy * dy > lim * lim });
        let free: Vec<(f64, f64, f64, u8, f64)> = options.iter().copied().filter(|&(x, y, _, l, _)| clear(x, y, l)).collect();
        let pool0 = if free.is_empty() { options } else { free };
        // (spawn tiles can be weighted, Feature.weight: a heavier one is picked more often; all 0, any at random)
        let weight_of = |o: &(f64, f64, f64, u8, f64)| o.4.max(0.0);
        let total = pool0.iter().fold(0.0, |a, o| a + weight_of(o));
        let mut roll = self.random() * total;
        let pick = if total > 0.0 {
            let mut pk = None;
            for o in &pool0 {
                roll -= weight_of(o);
                if roll < 0.0 {
                    pk = Some(*o);
                    break;
                }
            }
            pk.or(pool0.last().copied())
        } else {
            // (pool0[Math.floor(Math.random() * pool0.length)]: drawn even with no options at all)
            let k = (self.random() * pool0.len() as f64).floor() as usize;
            pool0.get(k).copied()
        };
        let (cx, cy, spread, pl, _) = pick?;
        self.players[i].pw.fl.spot = pl;
        // (a gravity map: the spawn's middle, give or take a hair sideways, gravity.rs)
        if self.grav.is_some() {
            return Some(self.grav_spot(cx, cy));
        }
        let (tx, ty, reach) = (cx.floor(), cy.floor(), spread.floor() as i64);
        let mut tiles = vec![];
        for dy in -reach..=reach {
            for dx in -reach..=reach {
                let (x, y) = (tx + dx as f64 + 0.5, ty + dy as f64 + 0.5);
                let (ex, ey) = (x - cx, y - cy);
                if ex * ex + ey * ey <= spread * spread && self.spawn_clear_z(i, x, y, true, self.ball_radius, false, pl) {
                    tiles.push((x, y));
                }
            }
        }
        let open: Vec<(f64, f64)> = tiles.iter().copied().filter(|&(x, y)| clear(x, y, pl)).collect();
        let pool = if open.is_empty() { tiles } else { open };
        if !pool.is_empty() {
            let k = (self.random() * pool.len() as f64).floor() as usize;
            return Some(pool[k]);
        }
        Some((cx, cy))
    }
    fn balls_on(&self, i: usize, x: f64, y: f64, r: f64, gap: f64, l: u8) -> Vec<usize> {
        self.balls_on_as(i, x, y, r, gap, l, false)
    }
    /// balls_on; `all`: balls that pass through count too (go-to's landing, drawn apart: hang.rs go_to_ball)
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn balls_on_as(&self, i: usize, x: f64, y: f64, r: f64, gap: f64, l: u8, all: bool) -> Vec<usize> {
        let mut out = vec![];
        for (k, o) in self.players.iter().enumerate() {
            // (balls that pass through each other don't count, ballrules.rs; nor balls on another layer, layers.rs)
            if k == i || !o.alive || o.h < 0 || (!all && self.passes(i, k)) || o.pw.fl.floor != l {
                continue;
            }
            let b = self.sim.body(o.h);
            let (dx, dy) = (b.px - x, b.py - y);
            let lim = r + self.radius_of(k) + gap;
            if dx * dx + dy * dy < lim * lim {
                out.push(k);
            }
        }
        out
    }
    /// Room.clearSpot: the nearest spot (quarter tiles, within 2 tiles) touching no ball
    fn clear_spot(&self, i: usize, x: f64, y: f64, l: u8) -> (f64, f64) {
        self.clear_spot_as(i, x, y, l, false)
    }
    /// clear_spot; `all`: touching no ball, those that pass through included (balls_on_as)
    pub(crate) fn clear_spot_as(&self, i: usize, x: f64, y: f64, l: u8, all: bool) -> (f64, f64) {
        const SPOT_REACH: f64 = 2.0;
        const SPOT_GAP: f64 = 0.05;
        let r = self.radius_of(i);
        if self.balls_on_as(i, x, y, r, SPOT_GAP, l, all).is_empty() {
            return (x, y);
        }
        let n = (SPOT_REACH * 4.0).round() as i64;
        let mut tries = vec![];
        // (a gravity map looks sideways only)
        let jn = if self.grav.is_some() { 0 } else { n };
        for j in -jn..=jn {
            for k in -n..=n {
                let d = js_hypot(k as f64, j as f64) / 4.0;
                if d > 0.0 && d <= SPOT_REACH {
                    tries.push((x + k as f64 / 4.0, y + j as f64 / 4.0, d));
                }
            }
        }
        tries.sort_by(|a, b| a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal));
        for (tx, ty, _) in tries {
            if self.spawn_clear_z(i, tx, ty, false, r, false, l) && self.balls_on_as(i, tx, ty, r, SPOT_GAP, l, all).is_empty() {
                return (tx, ty);
            }
        }
        (x, y)
    }
    /// Room.spawn for a ball that has its body: placed, stopped, landed, active, then nobody left inside it
    pub(crate) fn spawn(&mut self, i: usize) {
        // (a ball still in the engine's air is the floor's before it is placed: j3_release)
        let h0 = self.players[i].h;
        self.j3_release(h0);
        let at = match self.players[i].next_spawn.take() {
            Some(a) => Some(a),
            None => self.pick_spawn(i),
        };
        // (a sandbox on a draft with no spawn or flag yet: near the middle, sandbox.rs)
        let at = at.or_else(|| if self.sandbox.is_some() { self.middle_tile() } else { None });
        self.players[i].spawn_choice = None;
        let Some((ax, ay)) = at else {
            if self.players[i].h < 0 {
                self.players[i].alive = false;
            }
            return;
        };
        // (the spot's layer: layers.rs)
        let sl = self.spot_l(i);
        // (team checkpoints: whoever comes in sees their team's, cps.rs)
        self.checkpoints_spawn(i);
        self.players[i].portal_lock = -1;
        self.players[i].pu_in.clear();
        self.players[i].pad_in.clear();
        let (x, y) = self.clear_spot(i, ax, ay, sl);
        if self.players[i].h < 0 {
            self.create_ball(i, x, y);
        }
        let h = self.players[i].h;
        self.sim.set_transform(h, x, y, 0.0);
        self.sim.set_velocity(h, 0.0, 0.0);
        self.sim.set_angular_velocity(h, 0.0);
        self.land(i);
        // (Stomp's grace after a spawn, stomp.rs)
        self.stomp_spawned(i);
        // (resetPower keeping the charges: no paralysis, slowing, freeze or dash rest carried over; and a Space held
        // through the respawn isn't a fresh press)
        {
            let p = &mut self.players[i];
            p.stun = 0;
            p.slow = 0;
            p.frozen = 0;
            p.dash_cd = 0;
            p.oily = 0;
            p.hook = None;
            p.hz.lock = 0;
            p.action = p.keys & 16 != 0;
            // (and the gravity powers but Jet Burst's charges; the jump's rest over: gravity.rs)
            p.gj.gp = 0;
            p.gj.pounding = 0;
            p.gj.track = 0;
            p.gj.jump.cooldown = 0;
        }
        if self.players[i].iced {
            self.reset_mass(i);
        }
        // (resetPower keeping Heavy's ticks, the power from the powerups held through the pop, the fixture to match:
        // powers.rs)
        self.reset_power(i, true);
        // (Boost: a fresh meter, boost.rs; no item, items.rs)
        self.boost_spawn(i);
        self.items_lose(i);
        self.apply_power(i);
        // (on its spawn's layer: layers.rs)
        self.set_floor(i, sl);
        self.fit_ball(i);
        self.sim.set_active(h, true);
        self.unstack(i);
        // (portal-route: a placed ball routes by its team again, portalroute.rs routing_team)
        if self.players[i].ext.rpin.is_some() {
            self.players[i].ext.rpin = None;
        }
        let p = &mut self.players[i];
        p.alive = true;
        p.carrying = -1;
        self.events.push(Event::Spawn { id: p.id, q: false });
        // (the very rare golden ball: golden.rs)
        self.golden_spawn(i);
        // (a timed run waits for its start, runs.rs)
        {
            self.run_spawned(i);
        }
        // (Reach the goal: a fresh attempt unless back at a checkpoint, goal.rs)
        self.goal_spawned(i);
        // (Infection's hold to turn: the spawn grace, infect.rs)
        self.infect_spawned(i);
    }
    /// physics.ts createBall through B3World (createBody, its empty mass, the circle fixture's def and shape, planck's
    /// mass for it): the same calls as the TypeScript room's
    fn create_ball(&mut self, i: usize, x: f64, y: f64) {
        let ph = &self.phys;
        let (d, ad, r, f, rest) = (ph.damping, ph.angular_damping, self.ball_radius, ph.ball_friction, ph.wall_restitution);
        // (a gravity map's ball drags at gravityDamping; a new ball's powers start over, gravity.rs)
        let d = self.grav.as_ref().map_or(d, |g| g.damping);
        self.players[i].gj.gp = 0;
        self.players[i].gj.jet = 0;
        self.players[i].gj.pounding = 0;
        self.players[i].gj.track = 0;
        let id = self.players[i].id;
        let mut mass = std::f64::consts::PI * r * r;
        let mut inertia = mass * (0.5 * r * r + 0.0);
        // (Box movement: the world's shape is the box, boxy.rs)
        let boxed = self.world_box();
        // (a ball shape, the custom rule: shapes.rs)
        let shaped = if boxed { 0 } else { self.sim.shape_w };
        let (h, sh) = unsafe {
            let h = crate::tb2::tb_body_create(self.sim.w, 2, x as f32, y as f32, 0.0, d as f32, ad as f32, 1.0, 0);
            crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
            if boxed || shaped != 0 {
                (h, -1)
            } else {
                crate::tb2::tb_def(1.0, f as f32, rest as f32, 2, 65535, 0, 18);
                let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, r as f32);
                crate::tb2::tb_shape_set_fast(sh, 1);
                crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
                (h, sh)
            }
        };
        let sh = if boxed {
            let (sh, m) = self.create_box(h, id, x, y, d, rest);
            (mass, inertia) = (m, 0.0);
            sh
        } else if shaped != 0 {
            let (made, m, ii) = self.shape_fixtures(h, id, shaped, r, 1.0, f, rest, 2, 65535, false, d, false);
            (mass, inertia) = (m, ii);
            // (the body in the books; its head part's info kept)
            let info = self.sim.shapes[made[0] as usize].clone();
            self.sim.add_ball(h, made[0], id, x, y, d, f, rest, r);
            self.sim.shapes[made[0] as usize] = info;
            made[0]
        } else {
            self.sim.add_ball(h, sh, id, x, y, d, f, rest, r);
            sh
        };
        let p = &mut self.players[i];
        p.h = h;
        p.born = self.next.born;
        self.next.born += 1;
        p.shape = sh;
        p.cat = 2;
        p.mask = 65535;
        p.group = 0;
        p.mass = mass;
        p.inertia = inertia;
        p.base_mass = mass;
        p.base_inertia = inertia;
        // (a new body's power is new: physics.ts newPower; its fixture's density 1, powers.rs)
        p.pw.reset(false);
        p.pw.fix_dens = 1.0;
    }

    /// The room from its map alone: the world (the walls traced and built here, world.rs), the people
    /// joining in order (each a spawn pick, Math.random's draws in the TypeScript room's order, and a ball), then the
    /// game's start (resetGame: every ball's spawn picked again, in order). `base`: the game's settings and constants as
    /// the TypeScript room has them.
    /// The checked room (port M4 round 4): `Err(MAP_ENGINE)` when this engine can't play the map (room_gate), else the
    /// room. The one public way to a room from a map: the servers, the page's module, the bots' module and the tools all
    /// come here, so no caller can open a map the floor would stop on mid-game.
    pub fn from_map(map: &Value, base: &Value, teams: &[u8]) -> Result<Room, &'static str> {
        room_gate(Some(map), || Room::from_map_unchecked(map, base, teams))
    }
    /// Tests only: the room without the gate, for the tests of a mode the gate refuses today (Builder, a contraption on
    /// a refused map) so they keep running until the 3D objects milestone (M6) brings the capsule contact. Never a
    /// product path: it is compiled only under cfg(test), and room_gate_test's scan fails if that attribute goes.
    #[cfg(test)]
    pub(crate) fn from_map_unchecked_for_tests(map: &Value, base: &Value, teams: &[u8]) -> Room {
        Room::from_map_unchecked(map, base, teams)
    }
    fn from_map_unchecked(map: &Value, base: &Value, teams: &[u8]) -> Room {
        let mut room = Room::build_unchecked(map, base);
        room.next.load(base);
        // (the constructor's win on an Eggball map: first to 10, no mercy, eggline.rs)
        room.win_at_build();
        // (a recording whose room saved its timed runs, ONRUN=1: runs.rs)
        room.runs.on = base["onRun"].as_bool() == Some(true);
        // (a recording whose private room reported its clears, CLEARS=1: clears.rs)
        room.clears.on = base["clears"].as_bool() == Some(true);
        // (a recording of a group playtest's room, PLAYTEST=<session>: playtest.rs)
        if let Some(s) = base["playtest"].as_str() {
            room.make_playtest(s);
        }

        // (a private game holds its own map, for a restart: custom.rs)
        if room.is_private {
            if let Some(id) = map["id"].as_str().filter(|id| !room.next.catalog.contains_key(*id)) {
                room.next.catalog.insert(id.to_string(), nextgame::MapEntry { map: std::rc::Rc::new(map.clone()), pu_kinds: base["puKinds"].clone(), mode: map["mode"].as_str().unwrap_or("ctf").to_string() });
            }
        }
        // (the constructor's phase while the people join: a public room counts down, a private one warms up)
        room.phase = if room.is_private { PHASE_WARMUP } else { PHASE_COUNTDOWN };
        // (a people-only public room, GameHost.makeRoom's: bots off until the people vote them on)
        if base["humanOnly"].as_bool() == Some(true) {
            room.seats.human_only = true;
            room.next.bots_off = true;
        }
        // (Room.rankedRoom: a public room on a rated line; the Rust line's test room is unrated, as its recordings say)
        room.next.ranked_room = base["rankedRoom"].as_bool().unwrap_or(base["isPrivate"].as_bool() == Some(false));
        // (the TypeScript room's constructor draws once: its salt for hashes; then loadMap: every orb empty until the
        // first spawn time, and its first powerup picked, in the map's order)
        room.random();
        // (then loadMap's makeMode: Wisp's seed, wisp.rs)
        room.wisp_load();
        // (Mystery powerups, shared/puMystery.ts: a private game's, the host's rule else the map's own: powers.rs)
        room.pz.mystery = powers::mystery_on(base, map);
        room.reset_orbs();
        // (loadMap sets the orbs' states as they start, not as changes: no events)
        room.events.clear();
        // (then loadMap's syncMapBalls: the balls the map placed, first in the room, spares.rs; a page's predictor makes
        // them as the page does, each when it hears of it as of any ball: predict.rs open, tsoff-6)
        if base["predBalls"].as_bool() != Some(false) {
            room.sync_map_balls();
        }
        let own = rules::clean_rules(&map["game"]["rules"]);
        if room.is_private && map["game"].is_object() && base["mapGameLater"] != true {
            let host = room.settings["rules"].clone();
            if !own.is_empty() && base["settings"]["rules"].as_object().map_or(false, |r| !r.is_empty()) {
                room.settings["rules"] = serde_json::json!({});
                room.pz.mystery = room.mystery_for(map);
            }
            room.set_rules(own);
            if room.settings["rules"] != host {
                room.settings["rules"] = host;
                room.pz.mystery = room.mystery_for(map);
                room.mode_rules_live();
            }
        }
        // (a recording of Home's Hangout room or a place (trace-record.ts HANG=1, PLACE=...): made so before anyone
        // joins, as gameRoom.ts makes it from World's setup: hangrooms.rs)
        room.make_hang_from(base);
        // (the room's first seats as the recording's room filled them: its people joining in order, each asking for
        // its team, the bots balanced as each comes (a host with bots on, or a public room), then the seats left
        // filled with bots, red's then blue's, as trace-record.ts's room.addBot calls do)
        for (k, &team) in teams.iter().enumerate() {
            let pj = &base["players"][k];
            // (a bot, or a map ball: made above)
            if pj["bot"].is_string() || pj["spare"] == true {
                continue;
            }
            let name = pj["name"].as_str().map(|s| s.to_string()).unwrap_or_else(|| format!("P{k}"));
            let got = room.join_as(&name, None, Some(team), pj["key"].as_str().map(String::from), false, pj["userId"].as_i64());
            if let Some(i) = got.ok().and_then(|id| room.idx(id)) {
                room.players[i].ext.rec.stats_off = pj["statsOff"].as_bool() == Some(true);
                room.players[i].ext.pet = pj["pet"].as_str().filter(|x| *x != "none").map(String::from);
                room.players[i].ext.mark = pj["mark"].as_str().unwrap_or(crate::marks::FREE_MARK).to_string();
                room.players[i].ext.mark_tint = pj["markTint"].as_str().map(String::from);
                room.players[i].ext.ratings = ratings_of(&pj["ratings"]);
                // (chatGuard.ts setAccountFacts: when the account was made and its friends)
                room.players[i].ext.created = pj["created"].as_f64();
                room.players[i].ext.friends = pj["friends"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_i64()).collect());
            }
        }
        // (filled to the recorder's TEAM, `fillTo`: a map with its own game (MapDef.game, take_map_game) sets the room's
        // team size apart from it; an older recording without it, the team size)
        let size = base["fillTo"].as_u64().map_or(room.team_size, |n| n as usize);
        // (a people-only public room: no bots fill its seats; a custom game's lobby (tb-rooms serve, or a recording that
        // starts in it): its bots come with its people, as room.ts balanceBots adds them)
        let lobby = base["lobby"] == true;
        room.custom.lobby = lobby;
        let fill = !room.seats.human_only && !lobby;
        for team in [1u8, 2].into_iter().filter(|_| fill) {
            let have = room.team_count(team, true);
            for _ in have..size {
                let name = room.bot_name();
                room.add_bot(team, &name);
            }
        }
        if room.is_private && lobby {
            // (the lobby: the host starts the game)
        } else if room.is_private {
            // the game's start (the host's start message): everyone's spawn picked again, in order, quietly; a
            // countdown ending on the first tick, as trace-record.ts's
            let from = room.events.len();
            for i in 0..room.players.len() {
                room.players[i].next_spawn = None;
                room.spawn(i);
            }
            room.quiet_spawns(from);
            room.reset_orbs();
            room.infect_reset();
            room.mini_reset();
            room.knock_reset();
            room.race_reset();
            room.goal_reset();
            // (a custom game's Lives as the host's start begins them, Room.startCountdown's lives.begin: lives.rs; an
            {
                room.lives_begin();
            }
            room.phase = PHASE_COUNTDOWN;
            // (the host's start counts down from TIMING.startCountdown, which a mode's countdown may read: Recall's
            // path shows to its end, mini2.rs; then the recorder's countdown ends on the first tick)
            room.phase_ends = room.tick + nextgame::START_COUNTDOWN;
            room.mini_countdown();
            room.phase_ends = 1;
            room.infect_countdown();
            room.hang_countdown();
        } else {
            // (a public room counts down from the start: TIMING.firstCountdown)
            room.phase = PHASE_COUNTDOWN;
            room.phase_ends = nextgame::FIRST_COUNTDOWN;
        }
        // (a people-only room's link is open from the start too: its stand-ins play on the brain)
        if (room.players.iter().any(|p| p.bot.is_some()) || room.seats.human_only) {
            // (the link open before the first tick, as the recording's: its first state now)
            room.brain = Some(crate::brain::Link::new());
            room.brain_tick();
        }
        // (what the setup made, the joins and the start, goes out with the first tick, as the TypeScript room's does;
        // what it said, before anyone listened, doesn't)
        room.last_step_events = 0;
        room.out.clear();
        room
    }

    /// parseMap and createWorld for a map: the world (walls, the features' bodies), the features, a room with no
    /// one in it yet (the base: the recording's physics, timing and settings, the powerups this map gives)
    pub(crate) fn build(map: &Value, base: &Value) -> Result<Room, &'static str> {
        room_gate(Some(map), || Room::build_unchecked(map, base))
    }
    /// (the unchecked builder: private, reached only through room_gate, room_constructors_all_pass_the_gate)
    fn build_unchecked(map: &Value, base: &Value) -> Room {
        // (a map with layers: layers.rs)
        if layers::layered(map) {
            return Room::build_layered(map, base);
        }
        let mut grid: Vec<Vec<char>> = map["tiles"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().chars().collect()).collect();
        // (wall pieces: their cells read as wall, map.ts shapeGrid; wallpieces.rs)
        let shaped = crate::wallpieces::shape_grid(map, &mut grid);
        let grid = grid;
        let (gw, gh) = (grid[0].len() as i32, grid.len() as i32);
        let ph = &base["phys"];
        let w = unsafe {
            crate::tb2::tb_set_length_units(2.5);
            let o = &base["opt"];
            // (a side-view gravity map: the world pulls down at the map's gravity, gravity.rs)
            let w = crate::tb2::tb_world_create(0.0, gravity::map_gravity(map) as f32, num(o, "hertz") as f32, num(o, "dampingRatio") as f32, num(o, "pushMax") as f32, num(o, "restitutionThreshold") as f32, num(o, "maxSpeed") as f32, 1, if o["continuous"].as_bool() == Some(true) { 1 } else { 0 });
            // (room-563: a full world table gave -1, out of bounds in tb2.c; a panic closes this room instead)
            assert!(w >= 0, "tb2.c's world table is full");
            crate::tb2::tb_world_set_flags(w, 7);
            crate::tb2::tb_world_set_rigid_damping(w, num(o, "wallDampingRatio") as f32);
            w
        };
        // the walls body, its chains as capsules
        // (round each piece's own polygons on a map with pieces, map.ts traceShaped: wallpieces.rs)
        let loops: Vec<Vec<(f64, f64)>> = match &shaped {
            Some(s) => crate::wallpieces::trace_shaped(&grid, s),
            None => crate::mapgrid::trace_walls(&grid, gw, gh).into_iter().map(|lp| lp.into_iter().map(|p| (p.0 as f64, p.1 as f64)).collect()).collect(),
        };
        let (fr, rest) = (num(ph, "wallFriction"), num(ph, "wallRestitution"));
        let (calls, edges) = crate::world::wall_calls_f(w as f64, 0.0, &loops, fr, rest);
        let mut wall_body = -1;
        let mut shapes = vec![];
        let mut k = 0;
        // (each loop is a fixture of its own on the walls body: its def then one per edge; `fx` numbers them, for the
        // body's fixture list, shell.rs walls_off)
        let mut fx = -1i64;
        for (ci, c) in calls.iter().enumerate() {
            let a = &c.a;
            if c.name == "tb_def" && calls.get(ci + 1).map_or(false, |n| n.name == "tb_def") {
                fx += 1;
            }
            unsafe {
                match c.name {
                    "tb_body_create" => wall_body = crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1),
                    "tb_def" => crate::tb2::tb_def(a[0] as f32, a[1] as f32, a[2] as f32, a[3] as i32, a[4] as i32, a[5] as i32, a[6] as i32),
                    "tb_shape_capsule" => {
                        let h = crate::tb2::tb_shape_capsule(wall_body, a[1] as f32, a[2] as f32, a[3] as f32, a[4] as f32, a[5] as f32);
                        // (no shape: Box2D refuses an edge shorter than its slop, tb2.c finishShape; skipped as the facade's buildShapes does)
                        if h < 0 {
                            k += 1;
                            continue;
                        }
                        shapes.push(serde_json::json!({ "h": h, "body": wall_body, "fx": fx, "type": "static", "bullet": false, "kind": "wall", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": false, "round": false, "shape": "chain", "radius": null, "edge": edges[k].to_vec() }));
                        k += 1;
                    }
                    _ => unreachable!(),
                }
            }
        }
        // (drawn walls: a chain each on the walls body after the loops, then one per hole, each hit its own material:
        // drawn.rs)
        let mut own_mats: Vec<(i32, u8)> = vec![];
        for d in shaped.as_ref().map_or(&[][..], |s| s.drawn.as_slice()).iter().filter(|d| crate::drawn::solid(d)) {
            let mut rings: Vec<(&[(f64, f64)], bool, bool)> = vec![(&d.pts, d.closed, true)];
            for hole in d.holes.as_deref().unwrap_or(&[]) {
                rings.push((hole, true, false));
            }
            for (pts, closed, own) in rings {
                let (dc, de) = crate::world::chain_calls(wall_body as f64, pts, closed, fr, rest);
                fx += 1;
                // (the contact's child is the edge: B3World's shapeChild, zero-length edges skipped with their index)
                let mut edge_i: Vec<usize> = vec![];
                let n = if closed { pts.len() } else { pts.len().saturating_sub(1) };
                for i in 0..n {
                    if pts[i] != pts[(i + 1) % pts.len()] {
                        edge_i.push(i);
                    }
                }
                let mut k = 0;
                for c in &dc {
                    let a = &c.a;
                    unsafe {
                        match c.name {
                            "tb_def" => crate::tb2::tb_def(a[0] as f32, a[1] as f32, a[2] as f32, a[3] as i32, a[4] as i32, a[5] as i32, a[6] as i32),
                            "tb_shape_capsule" => {
                                let h = crate::tb2::tb_shape_capsule(wall_body, a[1] as f32, a[2] as f32, a[3] as f32, a[4] as f32, a[5] as f32);
                                // (no shape: Box2D refuses an edge shorter than its slop, tb2.c finishShape; skipped as the facade's buildShapes does)
                                if h < 0 {
                                    k += 1;
                                    continue;
                                }
                                shapes.push(serde_json::json!({ "h": h, "body": wall_body, "fx": fx, "type": "static", "bullet": false, "kind": "wall", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": false, "round": false, "shape": "chain", "radius": null, "edge": de[k].to_vec() }));
                                own_mats.push((h, if own { crate::drawn::edge_mat(d, edge_i[k]) } else { crate::drawn::mat_code(d.mat) }));
                                k += 1;
                            }
                            _ => unreachable!(),
                        }
                    }
                }
            }
        }
        // the ramp lips' body and its edges (air.rs), then the one-way walls' body (both empty on a plain map)
        let lip_body = unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) };
        let mut ground = air::Ground::of(&grid, base);
        // (an arena with a ceiling: every ball's height, Jump on or not, shell.rs)
        let arena = shell::shell_of(map);
        // (free kickers on a top-down map: one-tile ramps, the ramps' ground even with no ramp tile; none in an arena with
        // a ceiling, physics.ts createWorld's !shell && hasRamps: air.rs)
        let kicks = air::kickers_of(map);
        if !kicks.is_empty() && arena.is_none() && ground.is_none() {
            ground = Some(air::Ground::kickers(&grid, base));
        }
        // (a flat map with Jump on: the air without ramps, jump.rs)
        // (smooth terrain: the ground's own, with or without ramps, terrain.rs)
        let terr = terrain::terrain_of(map);
        // (a top-down map with a Hover pad: the same air, items.rs)
        if ground.is_none() && (jump::jump_map(map, base) || arena.is_some() || terr.is_some() || items::hover_map(map)) {
            ground = Some(air::Ground::flat(&grid, base));
        }
        if let Some(g) = ground.as_mut() {
            g.t = terr;
        }
        if let Some(g) = ground.as_mut() {
            g.kick = kicks;
            g.shell = arena.is_some();
            // (airTagsOn: off in Boostball)
            if boostball::bb_map(map) {
                g.tags = false;
            }
        }
        if let Some(g) = ground.as_mut() {
            g.build_lips(lip_body, fr, rest, &mut shapes);
            // (an arena with a ceiling: no ramps under the balls, top-down or gravity, createWorld's `!shell &&
            // hasRamps`; their lips stay, a lip being no wall the arena masks: rust-gaps-10)
            if arena.is_some() {
                g.drop_ramps();
            }
        }
        // (a side-view gravity map: the ramps' lips only, no ground under the balls, ramps.ts hasRamps; a ramp tile is
        // floor, its high edge a wall to what comes at it from beyond)
        // (a spike beside a ramp still doesn't reach a ball up it there: ramp_above)
        // (an arena with a ceiling on a gravity map keeps its flat ground: shellAir runs for every ball there too, room.ts)
        let gramp = if crate::room::gravity::map_gravity(map) > 0.0 && arena.is_none() { ground.take() } else { None };
        // (low walls, after the ramps' edges on the same body: bwalls.rs)
        bwalls::low_walls(lip_body, &grid, fr, rest, &mut shapes);
        let oneway_body = unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) };
        // (one-way drawn lines: an edge per segment, passable toward their side: drawn.rs, sim.rs oneway)
        let mut oneway: Vec<(i32, (f64, f64, f64))> = vec![];
        // (the one-way tiles: a diagonal one's edge as the grid is read, before the drawn lines'; the straight runs'
        // after them: oneway.rs)
        let (ow_diag, ow_runs) = oneway::tile_edges(&grid);
        let ow_drawn = crate::drawn::oneway_edges(shaped.as_ref().map_or(&[][..], |s| s.drawn.as_slice()));
        for (a, b, nx, ny, c) in ow_diag.into_iter().chain(ow_drawn).chain(ow_runs) {
            let h = unsafe {
                crate::tb2::tb_def(0.0, fr as f32, rest as f32, 1, 65535, 0, 0);
                crate::tb2::tb_shape_capsule(oneway_body, a.0 as f32, a.1 as f32, b.0 as f32, b.1 as f32, crate::world::SKIN as f32)
            };
            // (no shape: Box2D refuses an edge shorter than its slop, tb2.c finishShape; skipped as the facade's buildShapes does)
            if h < 0 {
                continue;
            }
            shapes.push(serde_json::json!({ "h": h, "body": oneway_body, "type": "static", "bullet": false, "kind": "wall", "sub": "oneway", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": false, "round": false, "shape": "edge", "radius": null, "edge": [a.0, a.1, b.0, b.1, 0, 0, 0, 0, 0, 0] }));
            oneway.push((h, (nx, ny, c)));
        }
        // the bumper posts and button walls, in the map's order (createWorld's feature loop: bumpers.rs, bwalls.rs)
        // (and the timed doors' bodies, an open phase's off once they're built: doors.rs)
        let mut doors = doors::Doors::default();
        let (mut bumpers, bwalls) = bwalls::posts_with(w, &grid, ph, fr, rest, &mut shapes, Some(&mut doors));
        // (each tile post's own kick, MapDef.bumperKick: bumpers.rs)
        bumpers.tile_kicks(map, &grid);
        doors.start();
        // (an arena with a ceiling: its surface keeps balls in, so the walls built so far touch nothing, createWorld's
        // loop after setDoors: the world's bodies newest first, each one's shapes in order; the pieces, free objects,
        // belts, movers (a crusher stays solid), props and the pit come after it and keep their filters: shell.rs)
        if arena.is_some() {
            shell::walls_off(&shapes);
        }
        // (the pieces, buildPieces after createWorld's feature loop: a gravity map's grind rails' body, then its
        // kickers': gpieces.rs)
        let pieces = gpieces::create(map, &grid);
        let mut loop_lm = vec![];
        let (rail_shapes, kick_shapes) = gpieces::bodies(w, pieces.as_ref(), &mut shapes, &mut loop_lm);
        // (free objects: a free bumper's post after those, then the gates', magnets' and blocks' bodies: freeobjs.rs)
        let fo_ix = crate::freeobjs::index(map);
        let mut obj_mags = vec![];
        crate::freeobjs::bodies(w, fo_ix.as_ref(), base, &mut bumpers, &mut shapes, &mut oneway, &mut own_mats, &mut obj_mags);
        // the belts, sand and bands, a one-sided band's frame on a body of its own (buildObjBodies: belts.rs)
        let belts = belts::create(w, map, &grid, ph, &mut shapes);
        // the hazards' crushers and platforms, a kinematic body each, then a gravity map's crumbling floor, a static body a
        // patch (buildTrapWorld: traps.rs)
        traps::mover_bodies(w, map, &grid, ph, num(base, "planckSlop"), &mut shapes);
        let (crumble_bodies, crumble_shapes) = traps::crumble_bodies(w, map, &grid, ph, &mut shapes);
        // contraptions' crates and movable blocks, after the hazards' world (buildContraptions: contraptions.rs)
        let mut ct = contraptions::build(w, map, base, &grid, &mut shapes, &mut own_mats);
        // the ball pit's rim and balls, synced as the props' dots (buildPit, after the contraptions: pit.rs)
        let mut pit = pit::build(w, map, &grid, &mut shapes);
        if let Some(pw) = pit.as_mut() {
            let cw = ct.get_or_insert_with(|| contraptions::CtWorld::with_ground(unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) }));
            match cw.sync_dots(pw.balls.len()) {
                Some(first) => pw.first_slot = first,
                None => panic!("a ball pit past the props block's slots isn't ported"),
            }
        }
        // Rally's big ball (loadMap's createPuck, before the mars balls: rally.rs)
        // (a page's predictor makes it when the page does, predict_egg.rs)
        let puck = if base["predBig"].as_bool() == Some(false) { None } else { rally::create(w, map, &grid, ph, &mut shapes) };
        // mars balls (loadMap, after the world): each rally ball tile in map order, up to MARS_MAX, on a map that isn't
        // rally's, a puck (physics.ts createPuck: the facade's calls) at its start spot (mars.rs)
        let mut mars = vec![];
        // (a page's predictor makes its mars balls as the page does, when it hears of them: predict_state.rs)
        if map["mode"].as_str() != Some("rally") && base["predMars"].as_bool() != Some(false) {
            let zones: Vec<(f64, f64)> = map["spawnZones"].as_array().map_or(vec![], |a| a.iter().map(|z| (z["x"].as_f64().unwrap_or(f64::NAN), z["y"].as_f64().unwrap_or(f64::NAN))).collect());
            let g = crate::mars::Grid { grid: &grid, w: gw, h: gh, zones };
            let (r, density, fr, rest) = (num(ph, "puckRadius"), num(ph, "puckDensity"), num(ph, "puckFriction"), num(ph, "puckRestitution"));
            let (d, ad) = (num(ph, "puckDamping"), num(ph, "angularDamping"));
            for (ty, row) in grid.iter().enumerate() {
                for (tx, &c) in row.iter().enumerate() {
                    if c != 'Q' || mars.len() >= crate::mars::MARS_MAX {
                        continue;
                    }
                    let (x, y) = crate::mars::mars_spot(&g, tx as i32, ty as i32, r);
                    let mass = density * std::f64::consts::PI * r * r;
                    let inertia = mass * (0.5 * r * r + 0.0);
                    let (h, sh) = unsafe {
                        let h = crate::tb2::tb_body_create(w, 2, x as f32, y as f32, 0.0, d as f32, ad as f32, 1.0, 0);
                        crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
                        crate::tb2::tb_def(density as f32, fr as f32, rest as f32, 8, 65535, 0, 18);
                        let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, r as f32);
                        crate::tb2::tb_shape_set_fast(sh, 1);
                        crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
                        (h, sh)
                    };
                    shapes.push(serde_json::json!({ "h": sh, "body": h, "type": "dynamic", "bullet": false, "kind": "puck", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": true, "round": true, "shape": "circle", "radius": r, "edge": null }));
                    mars.push(crate::mars::Mars { h, x, y, mass });
                }
            }
        }
        // Eggball: the egg and the spike posts (loadMap's new Eggball, after the mars balls: egg.rs)
        // (Frisbee's stall time, discStallTicks: a private game's rules, else 3 s)
        let stall = if base["isPrivate"].as_bool().unwrap_or(true) { base["settings"]["rules"]["discStall"].as_f64() } else { None };
        // (the free spikes on the ground, for the egg's posts after the tiles')
        let obj_spikes: Vec<(f64, f64)> = fo_ix.as_ref().map_or(vec![], |ix| ix.features().into_iter().filter(|(oi, ty, _, e)| *ty == "spike" && e.get("hole").is_none() && ix.list[*oi].l == 0).map(|(oi, ..)| (ix.list[oi].x, ix.list[oi].y)).collect());
        // (a page's predictor makes neither: the page's egg flies in a world of its own, predict_egg.rs)
        let egg = if base["predEgg"].as_bool() == Some(false) { None } else { egg::create(w, map, &grid, &obj_spikes, &mut shapes, js_round(stall.unwrap_or(3.0) * 60.0) as i64) };
        // Hockey's puck (the mode's constructor, makeMode after the new Eggball: hockey.rs)
        let hockey_puck = if base["predBig"].as_bool() == Some(false) { None } else { hockey::create(w, map, grid[0].len(), grid.len(), ph, &mut shapes) };
        // (Volleyball's ball, the mode's constructor too: volley.rs)
        let volley_ball = volley::create(w, map, &grid, &mut shapes);
        // (Boostball's big ball, the mode's constructor too: boostball.rs)
        // (a predictor's room makes none: the page makes its own, as Rally's; boostball.rs "the page's predictor")
        let bb_puck = if base["predBig"].as_bool() == Some(false) { None } else { boostball::create(w, map, grid[0].len(), grid.len(), ph, &mut shapes) };
        // the map's features in parseMap's order (row by row): spawns and flags
        let mut features = vec![];
        for (y, row) in grid.iter().enumerate() {
            for (x, &c) in row.iter().enumerate() {
                let (ty, team) = match c {
                    'r' => ("spawn", 1),
                    'b' => ("spawn", 2),
                    'R' => ("flag", 1),
                    'B' => ("flag", 2),
                    'o' => ("boost", 0),
                    'm' => ("boost", 1),
                    'n' => ("boost", 2),
                    '@' => ("bomb", 0),
                    'x' => ("button", 0),
                    'g' | 'k' | 'U' | 'I' | 'J' | 'K' => ("gate", 0),
                    'h' => ("gate", 1),
                    'j' => ("gate", 2),
                    // (a team portal: MapDef.tileTeam on its cell takes only that team's balls)
                    '*' | 'G' => ("spike", 0),
                    'w' => ("whitehole", 0),
                    'Y' => ("flag", 0),
                    '%' => ("powerup", 0),
                    '[' => ("endzone", 1),
                    ']' => ("endzone", 2),
                    '(' => ("speed", 1),
                    ')' => ("speed", 2),
                    '±' => ("speed", 0),
                    'Q' => ("rally", 0),
                    'e' => ("egg", 0),
                    'O' => ("bumper", 0),
                    'd' | 'D' => ("bwall", 0),
                    'c' => ("checkpoint", 0),
                    // (timed doors: doors.rs)
                    't' | 'T' => ("door", 0),
                    // (swap pads: swappad.rs)
                    '-' => ("swappad", 0),
                    // (a portal exit: a feature only, map.ts)
                    'P' => ("exit", 0),
                    // (the hazards pack's tile features: traps.rs)
                    '¦' => ("laser", 0),
                    '¨' => ("trap", 0),
                    'p' => ("portal", { let t = map["tileTeam"][format!("{x},{y}")].as_u64().unwrap_or(0); if (1..=4).contains(&t) { t } else { 0 } }),
                    _ => continue,
                };
                // (map.ts add: a team tile made green's or gold's by MapDef.tileTeam; not flags or gates)
                let team = if team != 0 && ty != "flag" && ty != "gate" {
                    match map["tileTeam"][format!("{x},{y}")].as_u64() { Some(t @ 1..=4) => t, _ => team }
                } else { team };
                let mut f = serde_json::json!({ "i": features.len(), "type": ty, "x": x, "y": y, "cx": x as f64 + 0.5, "cy": y as f64 + 0.5, "team": team });
                // (a boost's or bomb's own time to come back, MapDef.tileRest, in ticks: -1 never)
                if ty == "powerup" {
                    // (map.ts pickAt: the orb's own picks, else the map's; a rotating orb's turn, purules.rs)
                    let own = &map["puPick"][format!("{x},{y}")];
                    let list = if own.as_array().map_or(false, |a| !a.is_empty()) { own.clone() } else { map["puPickAll"].clone() };
                    let mut pick: Vec<String> = vec![];
                    for k in list.as_array().cloned().unwrap_or_default() {
                        if let Some(k) = k.as_str().filter(|k| POWERUPS.contains(k)) {
                            if !pick.iter().any(|p| p == k) {
                                pick.push(k.to_string());
                            }
                        }
                    }
                    if !pick.is_empty() {
                        f["pick"] = serde_json::json!(pick);
                    }
                    if let Some(r) = map["puRotate"][format!("{x},{y}")].as_f64().filter(|r| r.is_finite() && *r >= 5.0) {
                        f["rot"] = serde_json::json!(js_round(r.min(30.0) * 60.0) as i64);
                    }
                }
                // (a spawn tile's own radius, MapDef.spawnOpts, else spawnAll: 0 to 30 tiles; and its weight, 0 to 100)
                if ty == "spawn" {
                    let o = &map["spawnOpts"][format!("{x},{y}")];
                    let r = o["r"].as_f64().or_else(|| if o["r"].is_null() { map["spawnAll"]["r"].as_f64() } else { None });
                    if let Some(r) = r.filter(|r| r.is_finite()) {
                        f["spread"] = serde_json::json!(r.min(30.0).max(0.0));
                    }
                    let wt = o["w"].as_f64().or_else(|| if o["w"].is_null() { map["spawnAll"]["w"].as_f64() } else { None });
                    if let Some(wt) = wt.filter(|w| w.is_finite()) {
                        f["weight"] = serde_json::json!(wt.min(100.0).max(0.0));
                    }
                }
                if ty == "boost" || ty == "bomb" || ty == "powerup" {
                    if let Some(r) = map["tileRest"][format!("{x},{y}")].as_f64().filter(|r| r.is_finite()) {
                        f["rest"] = serde_json::json!(if r < 0.0 { -1 } else { js_round(r.min(600.0) * 60.0) as i64 });
                    }
                }
                match c {
                    'x' => {
                        f["targets"] = serde_json::json!([]);
                        // (MapDef.buttonHold, else buttonHoldAll: seconds; -1 the rest of the game)
                        let hs = &map["buttonHold"][format!("{x},{y}")];
                        let hs = if hs.is_null() { &map["buttonHoldAll"] } else { hs };
                        if let Some(v) = hs.as_f64().filter(|v| v.is_finite() && *v != 0.0) {
                            f["hold"] = serde_json::json!(if v < 0.0 { -1 } else { js_round(v.min(600.0) * 60.0) as i64 });
                        }
                    }
                    'g' | 'U' | 'I' | 'J' | 'K' => f["gateDefault"] = serde_json::json!("off"),
                    'k' => f["gateDefault"] = serde_json::json!("all"),
                    'h' => f["gateDefault"] = serde_json::json!("red"),
                    'd' => f["shutFirst"] = serde_json::json!(true),
                    'D' => f["shutFirst"] = serde_json::json!(false),
                    'j' => f["gateDefault"] = serde_json::json!("blue"),
                    // (a black or white hole's own k and reach, MapDef.holes: holes.rs)
                    'G' | 'w' => holes::tile_fields(map, x, y, c == 'w', &mut f),
                    _ => {}
                }
                if ty == "portal" {
                    // (MapDef.portalRest, else portalRestAll: seconds, 0 none; below 0 or not a number: the game's)
                    let pr = &map["portalRest"][format!("{x},{y}")];
                    let pr = if pr.is_null() { &map["portalRestAll"] } else { pr };
                    if let Some(v) = pr.as_f64().filter(|v| *v >= 0.0) {
                        f["rest"] = serde_json::json!(js_round(v.min(600.0) * 60.0) as i64);
                    }
                    // (MapDef.portalRoute: how its exits are picked, portalroute.rs)
                    let rt = &map["portalRoute"][format!("{x},{y}")];
                    if portalroute::code(rt) != 0 {
                        f["route"] = rt.clone();
                    }
                }
                if ty == "gate" {
                    f["gatePressed"] = serde_json::json!("team");
                    if let Some(d) = match c { 'U' => Some("7"), 'I' => Some("9"), 'J' => Some("1"), 'K' => Some("3"), _ => None } {
                        f["diag"] = serde_json::json!(d);
                    }
                }
                features.push(f);
            }
        }
        // links (map.ts resolveLinks): each button's targets, the first gate or bomb on each target tile, once each
        // (the first feature of a kind on a tile, found by the tile: each feature's tile listed once in the features'
        // order, so the same one a scan of every feature finds; a scan per target was quadratic, 6,144 gates on one
        // button seconds of a room's build, big-maps)
        let mut by_tile: std::collections::HashMap<(i64, i64), Vec<usize>> = std::collections::HashMap::new();
        for (i, f) in features.iter().enumerate() {
            if let (Some(x), Some(y)) = (f["x"].as_i64(), f["y"].as_i64()) {
                by_tile.entry((x, y)).or_default().push(i);
            }
        }
        let at = |features: &Vec<serde_json::Value>, c: &serde_json::Value, ty: &str| -> Option<usize> {
            let (x, y) = (c[0].as_i64()?, c[1].as_i64()?);
            by_tile.get(&(x, y))?.iter().copied().find(|&i| features[i]["type"].as_str() == Some(ty))
        };
        // (each button's targets so far as a set beside its list: once each, in the order first named)
        let mut named: std::collections::HashMap<usize, std::collections::HashSet<u64>> = std::collections::HashMap::new();
        for l in map["links"].as_array().cloned().unwrap_or_default() {
            let Some(b) = at(&features, &l["button"], "button") else { continue };
            for t in l["targets"].as_array().cloned().unwrap_or_default() {
                if let Some(g) = at(&features, &t, "gate").or_else(|| at(&features, &t, "bomb")).or_else(|| at(&features, &t, "bwall")).or_else(|| at(&features, &t, "laser")).or_else(|| at(&features, &t, "trap")) {
                    let seen = named.entry(b).or_insert_with(|| features[b]["targets"].as_array().map_or_else(Default::default, |a| a.iter().filter_map(|v| v.as_u64()).collect()));
                    if seen.insert(g as u64) {
                        features[b]["targets"].as_array_mut().unwrap().push(serde_json::json!(g));
                    }
                }
            }
        }
        // portals (resolveLinks): pairs both ways, then one-way trips grouped by portal (one: a plain trip; several:
        // exits by weight, the likeliest standing for the portal)
        // (rotations.rs playable never lets a map with layers in; an empty list is none, as parseMap reads it)
        debug_assert!(map["layers"].as_array().map_or(map["layers"].is_null(), |a| a.is_empty()), "maps with layers aren't ported");
        let send = |features: &mut Vec<serde_json::Value>, from: usize, to: &serde_json::Value| {
            let dest = at(features, to, "portal");
            features[from]["to"] = serde_json::json!([to[0].as_i64().unwrap(), to[1].as_i64().unwrap()]);
            features[from]["pair"] = match dest { Some(d) => serde_json::json!(d), None => serde_json::Value::Null };
        };
        for pr in map["portals"].as_array().cloned().unwrap_or_default() {
            let (a, b) = (&pr[0], &pr[1]);
            if let (Some(pa), Some(pb)) = (at(&features, a, "portal"), at(&features, b, "portal")) {
                if pa != pb {
                    send(&mut features, pa, b);
                    send(&mut features, pb, a);
                }
            }
            // (swap pads pair the same way: each knows the other, swappad.rs)
            if let (Some(sa), Some(sb)) = (at(&features, a, "swappad"), at(&features, b, "swappad")) {
                if sa != sb {
                    features[sa]["pair"] = serde_json::json!(sb);
                    features[sb]["pair"] = serde_json::json!(sa);
                }
            }
        }
        let (gw, gh) = (grid[0].len() as i64, grid.len() as i64);
        let ckey = |c: &serde_json::Value| { let l = c[2].as_i64().unwrap_or(0); if l != 0 { format!("{},{}:{}", c[0], c[1], l) } else { format!("{},{}", c[0], c[1]) } };
        let mut trips: Vec<(usize, Vec<(serde_json::Value, f64)>)> = vec![];
        for ow in map["oneWay"].as_array().cloned().unwrap_or_default() {
            let (a, b) = (&ow[0], &ow[1]);
            let Some(pa) = at(&features, a, "portal") else { continue };
            let (bx, by) = (b[0].as_i64().unwrap_or(-1), b[1].as_i64().unwrap_or(-1));
            let inside = bx >= 0 && by >= 0 && bx < gw && by < gh;
            let same = a[0] == b[0] && a[1] == b[1] && a[2].as_i64().unwrap_or(0) == b[2].as_i64().unwrap_or(0);
            if !inside || same {
                continue;
            }
            let k = match trips.iter().position(|t| t.0 == pa) { Some(k) => k, None => { trips.push((pa, vec![])); trips.len() - 1 } };
            if trips[k].1.iter().any(|t| t.0[0] == b[0] && t.0[1] == b[1] && t.0[2].as_i64().unwrap_or(0) == b[2].as_i64().unwrap_or(0)) {
                continue;
            }
            // (one to another layer: rotations.rs playable keeps such a map out; skipped rather than end the process)
            if b[2].as_i64().unwrap_or(0) != 0 {
                continue;
            }
            let wt = map["oneWayWeight"][format!("{}>{}", ckey(a), ckey(b))].as_f64().filter(|w| *w > 0.0 && w.is_finite()).unwrap_or(1.0);
            trips[k].1.push((serde_json::json!([bx, by]), wt));
        }
        for (pa, list) in trips {
            if list.len() == 1 {
                send(&mut features, pa, &list[0].0);
                continue;
            }
            let exits: Vec<serde_json::Value> = list.iter().map(|(to, w)| {
                let d = at(&features, to, "portal");
                serde_json::json!({ "to": to, "w": w, "pair": d })
            }).collect();
            features[pa]["exits"] = serde_json::json!(exits);
            // (the likeliest, first of equals)
            let mut best = &list[0];
            for t in &list {
                if t.1 > best.1 {
                    best = t;
                }
            }
            let to = best.0.clone();
            send(&mut features, pa, &to);
        }
        // crumbling floor patches, after every tile's feature (map.ts crumbleFeatures: traps.rs)
        for cells in traps::patches(map, &grid) {
            let (x, y) = (cells[0] % gw as i64, cells[0] / gw as i64);
            features.push(serde_json::json!({ "i": features.len(), "type": "crumble", "x": x, "y": y, "cx": x as f64 + 0.5, "cy": y as f64 + 0.5, "team": 0, "cells": cells }));
        }
        // spawn areas (MapDef.spawnZones), after every tile's: a spawn on the area's tile with its own spread (0 to 20)
        if let Some(zs) = map["spawnZones"].as_array() {
            let (gw, gh) = (grid[0].len() as f64, grid.len() as f64);
            for z in zs {
                let team = z["team"].as_u64().unwrap_or(0);
                let (zx, zy) = (z["x"].as_f64().unwrap_or(f64::NAN), z["y"].as_f64().unwrap_or(f64::NAN));
                if (team == 1 || team == 2) && zx >= 0.0 && zy >= 0.0 && zx < gw && zy < gh {
                    let (x, y) = (zx as i32, zy as i32);
                    let spread = z["r"].as_f64().filter(|r| !r.is_nan()).unwrap_or(0.0).min(20.0).max(0.0);
                    features.push(serde_json::json!({ "i": features.len(), "type": "spawn", "x": x, "y": y, "cx": x as f64 + 0.5, "cy": y as f64 + 0.5, "team": team, "spread": spread }));
                }
            }
        }
        // the free objects' features after every tile's, before the hazards' (map.ts addObjects: freeobjs.rs)
        crate::freeobjs::add_features(fo_ix.as_ref(), &mut features, gw, gh);
        // the hazards' features, after every other (buildTraps: hazard objects, tracks, their links, the spike blocks'
        // on/off state last: traps.rs)
        traps::add_features(map, &grid, &mut features);
        let js = serde_json::json!({ "shapes": shapes, "players": [], "features": features, "map": map, "phys": base["phys"], "timing": base["timing"], "opt": base["opt"], "planckSlop": base["planckSlop"], "thresh": base["thresh"], "seed": base["seed0"].as_u64().unwrap_or(1), "flagReset": base["flagReset"], "puKinds": base["puKinds"], "puRollIn": base["puRollIn"], "timeLimitMin": base["timeLimitMin"], "capLimit": base["capLimit"], "mercy": base["mercy"], "settings": base["settings"], "physFix": base["physFix"], "isPrivate": base["isPrivate"], "brainBusy": base["brainBusy"], "queue": base["queue"], "tick": 0 });
        let mut room = Room::from_setup_unchecked(w, &js, None);
        room.ct_take(ct, base);
        if let Some(pw) = pit.as_ref() {
            room.sim.pit_bodies = pw.balls.clone();
        }
        room.pit = pit;
        // (Infection's rules, infect.rs)
        room.infect = infect::create(map, base);
        room.trails = trails::create(map, &grid, base);
        room.knock = knock::create(map, &grid);
        room.mini = mini::create(map);
        room.hockey_take(hockey_puck);
        room.volley_take(volley_ball);
        // (a predictor's room makes no big ball, the page does: its spot and goals all the same, score-blast's push)
        room.bb_take(bb_puck.or_else(|| boostball::pred_spot(base, map, grid[0].len(), grid.len())));
        room.bumpers = bumpers;
        room.belts = belts.map(|(b, frame)| {
            room.sim.obj_walls = frame;
            b
        });
        // (water tiles and pools, on the grid after pieces and drawn walls: water.rs)
        room.water = water::create(map, &grid, ph);
        // (black and white holes from the features, the white holes' cores made among the posts: holes.rs)
        room.holes = holes::create(&js["features"], ph, room.bumpers.cores.iter().map(|c| c.0).collect());
        room.bumpers.place(&mut room.sim);
        room.bwalls = bwalls;
        room.bwalls_place();
        room.doors = doors;
        room.doors_place();
        room.race = race::create(map, base);
        room.goal = goal::create(map);
        // (a Race's Time trial: nobody bumps anybody, race.rs)
        room.sim.balls_pass = room.race_no_bump();
        // (wall materials, map.ts matOf: a material's own tile, else MapDef.wallMat on a plain wall or a corner; each
        // hit's in the pre-solve, sim.rs Mats; a map with none has no table)
        let mat: Vec<u8> = grid.iter().enumerate().flat_map(|(y, r)| r.iter().enumerate().map(move |(x, &c)| (x, y, c))).map(|(x, y, c)| match c {
            '=' => 1,
            '~' => 2,
            '&' => 3,
            '$' => 4,
            '#' | '7' | '9' | '1' | '3' => match map["wallMat"][format!("{x},{y}")].as_str() {
                Some("rubber") => 1,
                Some("cushion") => 2,
                Some("sticky") => 3,
                Some("slick") => 4,
                Some("ice") => 5,
                Some("metal") => 6,
                Some("bouncy") => 7,
                _ => 0,
            },
            _ => 0,
        }).collect();
        room.grav = gravity::Grav::of(map, base);
        room.traps.bodies = crumble_bodies;
        room.sim.sub_walls = crumble_shapes;
        room.sim.obj_mags = obj_mags;
        room.sim.rails = rail_shapes;
        room.sim.kickers = kick_shapes;
        room.sim.loop_lm = loop_lm.into_iter().collect();
        room.pieces = pieces;
        // (the map's cannons, a gravity map's or a top-down one's: cannon.rs)
        room.cannons = cannon::cannons_of(map, &grid);
        // (and the free cannons after them, rust-gaps-8)
        cannon::obj_cannons(&mut room.cannons, fo_ix.as_ref());
        if let Some(g) = room.grav.as_ref() {
            // (createBall's drag on a gravity map, and the pre-solve's landing rule)
            room.damping = g.damping;
            room.sim.grav_y = g.g;
            // (gravity feel 6: balls stand on balls, ballstand.rs)
            room.sim.ball_stand = g.feel6;
        }
        // (a piece's material on the cells it covers: wallpieces.rs)
        let mut mat = mat;
        if let Some(s) = &shaped {
            crate::wallpieces::piece_mats(s, gw as usize, &mut mat);
            room.grid = grid.clone();
        }
        room.sim.own_mat = own_mats.iter().copied().collect();
        room.sim.oneway = oneway.into_iter().collect();
        room.sim.gramp = gramp;
        // (deadly drawn walls: cad.rs DeadlyIndex, drawn.rs)
        room.deadly = shaped.as_ref().and_then(|s| crate::cad::DeadlyIndex::build(&s.drawn));
        // (and the magnet walls: their touches read the tile, a gravity map's grips too, gpieces.rs; a top-down map's touch
        // as a gravity map's, physics.ts's pre-solve)
        let magnets = room.pieces.as_ref().map_or(false, |p| p.mag.is_some());
        room.sim.magnet_tiles = magnets;
        if mat.iter().any(|&m| m != 0) || own_mats.iter().any(|m| m.1 != 0) || magnets {
            let ph = &base["phys"];
            // (map.ts bouncyOf: cleanBouncy(def.bouncy), 1 to 2 in twentieths, else BOUNCY.def 1.5)
            let bouncy = map["bouncy"].as_f64().filter(|v| v.is_finite()).map_or(1.5, |v| js_round(v.min(2.0).max(1.0) * 20.0) / 20.0);
            let sp = crate::sticky::StickyPhys { zone: num(ph, "stickyZone"), pull: num(ph, "stickyPull"), slick_pull: num(ph, "slickPull"), drag: num(ph, "stickyDrag"), slick_drag: num(ph, "slickDrag"), snap: num(ph, "stickySnap") };
            // (a top-down map's pull and drag; on a gravity map a sticky wall grips instead, gravity.rs)
            if room.grav.is_none() {
                // (drawn walls of a sticky material: each edge, stretch.ts stickyIndex; drawn.rs)
                let mut extra: Vec<[f64; 5]> = shaped.as_ref().map_or(vec![], |s| crate::drawn::sticky_edges(&s.drawn));
                // (and sticky blocks' edges: freeobjs.rs)
                extra.extend(crate::freeobjs::sticky_edges(fo_ix.as_ref()));
                room.sim.sticky = crate::sticky::index(&grid, &mat, &loops, &extra, map, sp, room.ball_radius);
            }
            room.sim.mats = Some(crate::sim::Mats { w: gw as i32, h: gh as i32, grid: grid.clone(), mat, rubber: num(ph, "rubberRestitution"), cushion: (num(ph, "cushionRestitution"), num(ph, "cushionFriction")), sticky: num(ph, "stickyRestitution"), bouncy });
        }
        room.sim.ground = ground;
        room.sim.shell = arena;
        room.sim.bb_puck = bb_puck.map_or(-1, |p| p.0);
        // (free magnet blocks' pull: freeobjs.rs; on a gravity map in its own input, gravity.rs)
        room.sim.magnets = crate::freeobjs::Magnets::of(fo_ix.as_ref());
        // (the bot policy: a server's rooms, or a recording that had it, botcaps.rs)
        room.caps.on = base["botPolicy"].as_bool().unwrap_or(false);
        // (the big balls' own linear damping in the facade's cache, as createPuck set it: an elastic band's push reads it,
        // belts.rs b.getLinearDamping(); rust-minimaps: Hockey's puck and Volleyball's ball on a user's map with a band)
        let mars_d = num(ph, "puckDamping");
        for m in &mars {
            room.sim.bodies[m.h as usize].damping = mars_d;
        }
        if let Some(&(h, _, _)) = hockey_puck.as_ref() {
            room.sim.bodies[h as usize].damping = hockey::HOCKEY_DAMPING;
        }
        if let Some(&(h, _, _)) = volley_ball.as_ref() {
            room.sim.bodies[h as usize].damping = volley::DAMPING;
        }
        if let Some(&(h, _)) = bb_puck.as_ref() {
            room.sim.bodies[h as usize].damping = boostball::BB_DAMPING;
        }
        room.mars = mars;
        room.rally_take(puck);
        if let Some(e) = &egg {
            e.place_posts(&mut room.sim);
        }
        room.eggs.egg = egg;
        // (the map's script, after the gates' buttons: it adds the unwired gates, scriptroom.rs)
        room.script_create(map);
        room
    }

    fn unstack(&mut self, i: usize) {
        let h = self.players[i].h;
        let r = self.radius_of(i);
        let (cx, cy) = (self.sim.body(h).px, self.sim.body(h).py);
        // (room.ts unstack: each ball it overlaps pushed straight out to just clear of it, if that's open floor; else this
        // one steps out the other way; on its layer, layers.rs)
        let (mut cx, mut cy) = (cx, cy);
        let l = self.floor_of(i);
        for o in self.balls_on(i, cx, cy, r, 0.0, l) {
            let oh = self.players[o].h;
            let (qx, qy, qa) = (self.sim.body(oh).px, self.sim.body(oh).py, self.sim.body(oh).angle);
            let (mut dx, mut dy) = (qx - cx, qy - cy);
            let mut d = js_hypot(dx, dy);
            if d < 1e-4 {
                dx = 1.0;
                dy = 0.0;
                d = 1.0;
            }
            let ro = self.radius_of(o);
            let need = r + ro + 0.02;
            let (ox, oy) = (cx + (dx / d) * need, cy + (dy / d) * need);
            if self.spawn_clear_z(o, ox, oy, false, ro, true, l) {
                self.sim.set_transform(oh, ox, oy, qa);
                self.players[o].ppx = ox;
                self.players[o].ppy = oy;
                continue;
            }
            let (px, py) = (qx - (dx / d) * need, qy - (dy / d) * need);
            if self.spawn_clear_z(i, px, py, false, r, false, l) {
                self.sim.set_transform(h, px, py, 0.0);
                self.players[i].ppx = px;
                self.players[i].ppy = py;
                // (the ball's own place read again, as c in the TypeScript room is the body's live position)
                cx = px;
                cy = py;
            }
        }
    }
    /// flagRule: an enemy flag at home is grabbed; your own at home while you carry is a cap
    fn flag_rule(&mut self, i: usize, fi: usize) {
        let p = self.players[i].clone();
        let ft = self.feats[fi].team;
        let fid = fi as i32;
        let home = !self.carrier.iter().any(|c| c.0 == fid);
        // (a neutral map ball grabs only a neutral flag and caps nothing, spares.rs; Neutral flag: only the neutral flag
        // is grabbed, and a capture is in an end zone)
        if p.team == 0 || self.nf {
            if ft == 0 && home && p.carrying < 0 && self.tick >= self.flag_lock {
                self.grab(i, fi);
            }
            return;
        }
        if ft != p.team {
            if home && p.carrying < 0 {
                self.grab(i, fi);
            }
        } else if home && p.carrying >= 0 {
            self.capture(i);
        }
    }
    /// Room.grab
    fn grab(&mut self, i: usize, fi: usize) {
        if self.phase == PHASE_ENDED {
            return;
        }
        let id = self.players[i].id;
        self.players[i].carrying = fi as i32;
        self.players[i].shield_until = self.tick + self.grab_shield;
        self.carrier.push((fi as i32, id));
        if self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME {
            self.players[i].ext.stats.grabs += 1;
            self.st_grabbed(i, fi as i32);
        }
        self.events.push(Event::Grab { id, flag: fi as i32 });
        self.overtime_juke(i);
    }
    /// Room.capture (no flag reset: a private game's setting; the score, the cap limit off)
    fn capture(&mut self, i: usize) {
        // (a timed run ends here, runs.rs; then a gravity map's checkpoints clear for the capper and the team they
        // capped against, cps.rs)
        // (Reach the goal: only at the goal, the mode's own finish)
        if !goal::goal_on(&self.map_def) {
            self.run_finished(i);
        }
        if self.grav.is_some() {
            let (id, team) = (self.players[i].id, self.players[i].team);
            self.clear_checkpoints(cps::Who::Capped(id, match team { 1 => 2, 2 => 1, t => t }));
        }
        let p = self.players[i].clone();
        let fl = p.carrying;
        self.players[i].carrying = -1;
        self.carrier.retain(|c| c.0 != fl);
        self.events.push(Event::Cap { id: p.id, team: p.team });
        if self.flag_reset > 0 {
            self.flag_lock = self.tick + self.flag_reset;
        }
        if self.phase != PHASE_PLAYING && self.phase != PHASE_OVERTIME {
            return;
        }
        self.players[i].ext.stats.captures += 1;
        self.sb_capped(i);
        self.st_capped(i);
        self.rec_cap(p.id);
        // (Room.addPoint: the cap limit, the mercy lead or overtime's next cap ends it; nothing when won by hold time)
        if self.hold_win() != 0 {
            return;
        }
        let ti = (p.team - 1) as usize;
        self.st_scored(p.team, 1);
        self.score[ti] += 1;
        self.rec_point(ti);
        let lead = (self.score[0] as i64 - self.score[1] as i64).unsigned_abs() as u32;
        if self.phase == PHASE_OVERTIME || (self.cap_limit > 0 && self.score[ti] >= self.cap_limit) || (self.mercy > 0 && lead >= self.mercy) {
            self.end_game();
        }
    }
    /// Room.endGame for the field: over, the field held still now or after a winning cap's finale
    /// (pub(crate): room-wasm's dev and test act 'end' calls it too)
    pub(crate) fn end_game(&mut self) {
        // (a sandbox never ends, so nothing in it is ever recorded: sandbox.rs)
        if self.sandbox.is_some() {
            return;
        }
        self.pause_off();
        self.clear_checkpoints(cps::Who::All);
        let overtime = self.phase == PHASE_OVERTIME;
        self.phase = PHASE_ENDED;
        // (the leave status again now the game is over, so the page drops "leaving costs" between games: ranked.rs
        // send_rated, after this tick's snapshot)
        self.rated_due = true;
        self.st_end();
        let on_cap = self.events.iter().any(|e| matches!(e, Event::Cap { .. }));
        self.end_hold_at = self.tick + if on_cap { END_FINALE_TICKS } else { 0 };
        self.end_still = false;
        self.phase_ends = self.tick + END_SCREEN;
        self.end_tick = self.tick;
        self.potg_at = self.tick + 90;
        // (a duel's leaver not back forfeits, whatever the score: duel.rs)
        let fo = self.duel_end();
        // (a public room: the next map, and the vote over it)
        self.end_next();
        // the end's result for everyone (Room.endGame's 'end'), with who can get a thumbs-up or a clap (kudos.rs)
        let mut r = self.end_json();
        if let Some((winner, row, fo)) = fo {
            r["winner"] = serde_json::json!(winner);
            if let Some(a) = r["players"].as_array_mut() {
                a.push(row);
            }
            self.duel.ended = Some(fo);
        }
        // (a ranked match a team forfeited: rankedmatch.rs)
        self.lr_end(&mut r);
        self.kudos_open(&mut r);
        self.lives_stop();
        // (a party's round: its points and standings, the break, party.rs)
        self.party_end(&mut r);
        self.end_out = Some(serde_json::json!({ "t": "end", "result": r }).to_string());
        // the game's record for World (records.rs), with each team player's stats as the result has them
        let rated = self.ratings();
        self.record_payload(&r, &rated, overtime);
    }
    /// Room.freeId: the lowest id no ball has (nor a held ranked seat: ranked.rs)
    fn free_id(&self) -> u8 {
        (1..250).find(|&i| !self.players.iter().any(|p| p.id == i as u8) && !self.held_ids().any(|h| h == i as u8) && self.duel.left.as_ref().map_or(true, |d| d.id != i as u8)).unwrap_or(0) as u8
    }
    fn team_count(&self, team: u8, bots: bool) -> usize {
        // (spare balls hold no seat, spares.rs)
        self.players.iter().filter(|p| p.team == team && !p.spare && (bots || p.bot.is_none())).count()
    }
    /// a new ball's Player, at no spot yet
    fn blank_player(&self, id: u8, name: &str, bot: Option<String>, team: u8, queued: bool) -> Player {
        Player { bot, name: name.to_string(), joined: self.tick, waiting: queued, id, team, h: -1, born: 0, ext: Default::default(), alive: false, carrying: -1, shield_until: 0, keys: 0, pvx: 0.0, pvy: 0.0, ppx: 0.0, ppy: 0.0, portal_lock: -1, pu: [0; 29], pu_in: vec![], pad_in: vec![], action: false, pu_at: [0; 29], stun: 0, slow: 0, frozen: 0, iced: false, dash: 0, dash_cd: 0, oil: 0, oily: 0, sit: 0, grapple: 0, hook: None, ot_pops: 0, ot_juke_own: None, swap_safe: 0, gate_pass: 0, spike_pass: 0, respawn_at: 0, next_spawn: None, spawn_choice: None, spare: false, spawn_shown: false, shape: -1, cat: 2, mask: 65535, group: 0, mass: 0.0, inertia: 0.0, base_mass: 0.0, base_inertia: 0.0, gj: Default::default(), pw: Default::default(), hz: Default::default(), tm: Default::default() }
    }
    /// a ball pushed as it is (Room.addSpare's: no join, no line, no bots balanced), its id
    fn add_player_raw(&mut self, name: &str, bot: Option<String>, team: u8, queued: bool) -> Option<u8> {
        let id = self.free_id();
        if id == 0 {
            return None;
        }
        self.votes_forget(id);
        let p = self.blank_player(id, name, bot, team, queued);
        self.players.push(p);
        let t = self.tick;
        self.players.last_mut().unwrap().ext.last_active = t;
        Some(id)
    }
    /// Room.addPlayer for a person or a bot coming in mid-game (no ranked seat plans):
    /// the team asked for, else the side with fewer people (then fewer balls, then red), a spectator once the teams
    /// are full of people; a spawn; then the bots balanced for a person
    /// (the new ball's id: the bots balanced after it may move it in the list)
    pub fn add_player(&mut self, name: &str, bot: Option<String>, team: Option<u8>) -> Option<u8> {
        self.add_player_keyed(name, bot, team, None)
    }
    /// Room.addPlayer with the key a person comes back by (seathold.rs): back within the rejoin window of leaving this
    /// live game, their team (if it has a seat), stats and the rejoin wait; their own ball back from the bot driving
    /// it; a newcomer takes the oldest bot-driven ball before an empty seat
    pub fn add_player_keyed(&mut self, name: &str, bot: Option<String>, team: Option<u8>, key: Option<String>) -> Option<u8> {
        self.join(name, bot, team, key, false).ok()
    }
    /// addPlayer with the spectator limit held for this join when `cap` (a page's, never staff: spectators.rs): Err
    /// "spectators" when it would spectate past the limit (nobody added, its rejoin entry kept), Err "full" with no id
    /// left
    pub fn join(&mut self, name: &str, bot: Option<String>, team: Option<u8>, key: Option<String>, cap: bool) -> Result<u8, &'static str> {
        self.join_as(name, bot, team, key, cap, None)
    }
    /// join for an account (`user`: its id, as host.ts's addPlayer has it: its streak and leave marks, records.rs)
    pub fn join_as(&mut self, name: &str, bot: Option<String>, team: Option<u8>, key: Option<String>, cap: bool, user: Option<i64>) -> Result<u8, &'static str> {
        self.join_seat(name, bot, team, key, cap, user, None, false)
    }
    /// join_as with a ranked game's way in (ranked.rs seatPlan): `seat`, a released seat's token from the waiting line;
    /// `matched`, Quick Play picked this room (not a link)
    #[allow(clippy::too_many_arguments)]
    pub fn join_seat(&mut self, name: &str, bot: Option<String>, team: Option<u8>, key: Option<String>, cap: bool, user: Option<i64>, seat: Option<&str>, matched: bool) -> Result<u8, &'static str> {
        let id = self.free_id();
        if id == 0 {
            return Err("full");
        }
        self.votes_forget(id);
        let is_bot = bot.is_some();
        // (a carried game's person back within PENDING_MS: their team, then their ball where it was: carry.rs)
        let carried = if !is_bot && team.is_none() { self.carried_take(key.as_deref()) } else { None };
        let team = team.or_else(|| carried.as_ref().and_then(|b| self.carried_team(b)));
        let asked = team;
        let mut team = team;
        let mut queued = false;
        // (a ranked game: their held seat back, a released one from the line, or watching)
        let plan = if !is_bot && asked != Some(0) { self.seat_plan(key.as_deref(), seat, matched) } else { None };
        if let Some(pl) = &plan {
            team = Some(pl.team);
            queued = pl.team == 0;
        }
        let back = match &key {
            Some(k) if !is_bot && self.live() => {
                let at = self.seats.recent_left.iter().position(|x| x.0 == *k);
                at.map(|at| self.seats.recent_left.remove(at).1)
            }
            _ => None,
        };
        // (back in the duel they left: no forfeit, duel.rs)
        if back.is_some() {
            self.duel_back(key.as_deref());
        }
        // (back before the end: their win streak isn't ended for leaving)
        if let (Some(u), false) = (user, is_bot) {
            self.rec_joined(Some(u), false, 0);
        }
        let own = match &key {
            Some(k) if !is_bot && asked != Some(0) => self.driven_for(k),
            _ => None,
        };
        // (a released ranked seat from the line: its stand-in's ball)
        let fill = plan.as_ref().and_then(|pl| self.fill_bot(pl));
        // (group-hold: a person the room seats by its own pick takes no seat a group's hold keeps for its members on the
        // way, groups.rs held_seat; World's seats, a ranked plan and a carried game's people keep theirs)
        let held_out = !is_bot && asked.is_none() && plan.is_none() && carried.is_none();
        let taking = own.or(fill).or_else(|| if !is_bot && team.is_none() && asked != Some(0) { self.open_driven() } else { None });
        let taking = taking.filter(|&b| !held_out || own == Some(b) || !self.idx(b).map_or(false, |k| self.held_seat(self.players[k].team)));
        if let Some(b) = taking.and_then(|b| self.idx(b)) {
            team = Some(self.players[b].team);
        }
        if let Some(bk) = &back {
            if team.is_none() && bk.team != 0 && self.team_count(bk.team, false) < self.team_size && !(held_out && self.held_seat(bk.team)) {
                team = Some(bk.team);
            }
        }
        let team = match team {
            Some(t) => t,
            None => {
                let (r, b) = (self.team_count(1, false), self.team_count(2, false));
                let (ra, ba) = (self.team_count(1, true), self.team_count(2, true));
                let mut t = if r < b { 1 } else if b < r { 2 } else if ra <= ba { 1 } else { 2 };
                // (3 or 4 teams: the emptiest, fourteams.rs)
                if self.n_teams() > 2 {
                    t = self.emptiest_team(false).unwrap_or(1);
                }
                // (or the side whose duel's leaver may come back: duel.rs; or a seat a group's hold keeps)
                if !is_bot && (self.players.iter().filter(|p| p.bot.is_none() && !p.spare && p.team != 0).count() >= self.team_size * self.n_teams() || self.duel_held_team() == Some(t) || (held_out && self.held_seat(t))) {
                    t = 0;
                    queued = true;
                }
                t
            }
        };
        // (spectating past the limit, spectators.rs: nobody added; their rejoin entry stays for a later seat)
        if cap && !is_bot && team == 0 && self.spectators_full() {
            if let (Some(bk), Some(k)) = (back.clone(), &key) {
                self.seats.recent_left.push((k.clone(), bk));
            }
            return Err("spectators");
        }
        // (back within the rejoin window, or back on a team: that leave doesn't count)
        if !is_bot {
            self.rec_joined(user, back.is_some(), team);
        }
        let tick = self.tick;
        self.players.push(self.blank_player(id, name, bot, team, queued));
        let i = self.players.len() - 1;
        {
            let p = &mut self.players[i];
            p.ext.last_active = tick;
            p.ext.key = key.clone();
            if !is_bot {
                p.ext.user_id = user;
            }
            if let Some(bk) = &back {
                p.ext.stats = bk.stats.clone();
                // (a refresh keeps a switch bonus, back on the same team, and never earns a second one)
                p.ext.helped = bk.helped && team == bk.team;
                p.ext.help_spent = bk.help_spent;
                // (portal-route: their ball's Turn counts in this game, portalroute.rs)
                p.ext.turns = bk.turns.clone();
                // (portal-route Player: their old slot asked back, on the same team: portalroute.rs route_slots)
                p.ext.slot_want = bk.slot.filter(|s| s.0 == team).map(|s| s.1);
                if key.as_deref().map_or(false, |k| k.starts_with("g:")) {
                    p.name = bk.name.clone();
                }
            }
            // (their stats from before, from the bot's entry: the bot's play is the bot's)
            if let (Some(_), Some(k), None) = (own, &key, &plan) {
                if let Some(d) = self.seats.driven.iter().find(|d| d.0 == *k) {
                    p.ext.stats = d.1.stats.clone();
                }
            }
        }
        // (a ranked seat: theirs back with its stats, or the line's: ranked.rs seatApply; a stand-in may go)
        if let Some(pl) = &plan {
            self.seat_apply(id, pl);
        }
        let i = self.idx(id).unwrap();
        // (the first person in hosts a custom game: Room.hostId)
        if !is_bot && self.next.host_id == 0 && !self.custom.m.nobody {
            self.next.host_id = id;
        }
        // (a custom game moved here from another server, room-handoff: its host hosts again when they come back)
        if carried.is_some() && key.is_some() && self.carry.host.is_some() && self.carry.host == key {
            self.carry.host = None;
            self.next.host_id = id;
        }
        if team != 0 {
            // (joining a team that's behind: a save attempt, records.rs; a held seat keeps what it had, a seat taken
            // mid-game is a replacement's)
            if plan.is_none() {
                self.note_save_attempt(i);
            }
            // (the 10 s wait is for leaving a game in play; a refresh or a rejoin before the game starts is free)
            let wait = match &back {
                _ if taking.is_some() => 0,
                Some(bk) if !bk.pre && self.phase != PHASE_COUNTDOWN => self.rejoin_wait(bk.at),
                _ if plan.as_ref().map_or(false, Self::plan_reclaims) => Self::rejoin_wait_held(),
                _ => 0,
            };
            if wait > 0 {
                self.bench(i, wait, true);
            } else if !is_bot && taking.is_none() && carried.is_none() && plan.is_none() && self.in_place_on() {
                // (join-in-place: a bot's ball where it is, from the bots' balance below; joinplace.rs)
                self.seats.in_place = Some(id);
            } else {
                self.spawn(i);
            }
            if let Some(b) = taking {
                self.take_driven(id, b, own.is_some());
            }
            // (any stand-in still here for them goes)
            self.settle_stand_ins(id);
            self.infect_joined(id);
            self.trails_joined(id);
            self.knock_joined(id);
            self.mini_joined(id);
            self.race_joined(id);
            self.goal_joined(id);
            if let Some(i) = self.idx(id) {
                self.lives_joined(i);
            }
        }
        if let (Some(b), Some(i)) = (&carried, self.idx(id)) {
            self.carried_place(i, b);
        }
        if is_bot && self.brain.is_none() {
            self.brain = Some(crate::brain::Link::new());
        }
        if !is_bot {
            self.balance_bots();
            // (no bot's ball for the seat: a spawn as before, joinplace.rs)
            self.in_place_done();
            // (after the start message, the mode's sync: Light trails' points, trails.rs)
            self.trails_sync_to(id);
            // (put to watch, not asked for: why; this join line is their announced state: watching.rs)
            self.joined_watching(id, queued, plan.is_some(), back.as_ref().map(|b| b.team));
            if let Some(i) = self.idx(id) {
                let p = &self.players[i];
                let team_lc = msgs::team_name(p.team).to_lowercase();
                let text = if back.is_some() && p.team != 0 {
                    let wait_s = if !p.alive { (p.respawn_at as f64 - self.tick as f64) / 60.0 } else { 0.0 };
                    let wait_s = wait_s.ceil();
                    format!("{} rejoined {team_lc}{}.", p.name, if wait_s > 0.0 { format!(" (back in {} s)", js_num(wait_s)) } else { String::new() })
                } else {
                    format!("{} joined {team_lc}.", p.name)
                };
                self.system(&text, Some("join"));
            }
        }
        // (portal-route Player: the new ball's slot, the lowest its team does not hold or the one it asks back)
        self.route_slots();
        // (a Rapier 3D room: the new ball in the world now)
        if let Some(h) = self.players.iter().find(|p| p.id == id).map(|p| p.h) {
            self.j3_place(h);
        }
        Ok(id)
    }
    pub fn add_bot(&mut self, team: u8, name: &str) -> Option<u8> {
        let trail = ["streak", "bubbles", "sparks"][(self.random() * 3.0).floor() as usize];
        let pet = if self.random() < if self.hang_on() { 1.0 } else { 0.4 } { Some(BOT_PETS[(self.random() * BOT_PETS.len() as f64).floor() as usize]) } else { None };
        // (new Bot(): no level of its own, so the room's, settings.botLevel)
        let level = self.settings["botLevel"].as_str().unwrap_or("expert").to_string();
        let id = self.add_player(name, Some(level), Some(team))?;
        if let Some(i) = self.idx(id) {
            self.players[i].ext.trail = trail.into();
            self.players[i].ext.pet = pet.map(|p| p.to_string());
        }
        Some(id)
    }
    /// GameHost.evict's room part (net.rs evict): account `user`'s players out of the room as a leave, `block` keeps it
    /// out. Ends on its own list (each player found first, removed once), never on the room's state after a removal:
    /// a removal that did not take (round 5 held one mid-tick) once spun the loop forever.
    /// `gone` hears each player's id before its removal (net.rs: the seat out). Returns the turns taken (at most the
    /// players found)
    pub fn evict_user(&mut self, user: i64, block: bool, mut gone: impl FnMut(u8)) -> usize {
        let ids: Vec<u8> = self.players.iter().filter(|p| p.bot.is_none() && p.ext.user_id == Some(user)).map(|p| p.id).collect();
        let mut turns = 0;
        for id in ids {
            let Some(i) = self.index_of(id) else { continue };
            turns += 1;
            if block && !self.seats.banned.contains(&user) {
                self.seats.banned.push(user);
            }
            gone(id);
            self.remove_player(i);
        }
        turns
    }
    /// Room.removePlayer for a ball leaving: a person leaving a live game noted for coming back and their ball
    /// handed to a bot (seathold.rs), else popped (the flag home, its powerups gone); its body destroyed, out of the
    /// room; then the bots balanced for a person
    pub fn remove_player(&mut self, i: usize) {
        if self.players[i].team != 0 {
        }
        // (their rope goes with them: tether.rs)
        self.tether_leave(i);
        // (a spare ball goes as a bot does: no line, no leave, nobody hosts after it; spares.rs)
        let was_bot = self.players[i].bot.is_some() || self.players[i].spare;
        let gone_id = self.players[i].id;
        self.sit_window.retain(|w| w.0 != gone_id && w.1 != gone_id);
        self.seats.join_queue.retain(|q| *q != gone_id);
        self.seats.join_waits.retain(|w| w.0 != gone_id);
        // (join-count: a count this joiner waited on is called off for everyone, joincount.rs; join_wait_tick never sees
        // them once their wait is gone)
        self.count_cancel_by(gone_id);
        // (left for a ranked match: their row stays in this game's record, rankedmatch.rs)
        self.lr_left_for_ranked(i);
        self.seat_left(i);
        // (a duel that was going to count: held for its leaver, duel.rs)
        self.note_duel_leave(i);
        // (left while it's played, shared/leaveLoss.ts: not when the game removed them, nor when voted out)
        if !self.players[i].ext.rec.game_out && !self.players[i].ext.voted_out {
            self.note_leave(i);
        }
        if self.players[i].alive {
            self.pop(i, None, "leave", None);
            // (Room.clearPowerups at a leave: each running powerup's end)
            let t = self.tick;
            for k in 0..POWERUPS.len() {
                if self.players[i].pu[k] > t {
                    self.events.push(Event::PuEnd { id: self.players[i].id, kind: k });
                }
            }
        }
        if self.players[i].h >= 0 {
            let (h, sh) = (self.players[i].h, self.players[i].shape);
            self.sim.destroy_ball(h, sh);
        }
        let gone = self.players.remove(i);
        self.egg_forget(gone.id);
        self.rally_forget(gone.id);
        // (a Hangout's map vote counts the people still here, hangrooms.rs)
        if gone.bot.is_none() {
            self.hang_check();
        }
        if gone.team != 0 {
            self.infect_left();
            self.trails_left(gone.id);
            self.mini_left(gone.id);
            self.goal_left(gone.id);
        }
        if !was_bot {
            // (leave-to: "<name> went to <place>." where it may be said, else "<name> left."; leaveto.rs)
            self.say_left(&gone);
            // (the last person gone: the room reports at once, reportPace.ts reportEvery with onPeopleGone)
            if self.players.iter().all(|p| p.bot.is_some() || p.spare) {
                self.people_gone = true;
            }
        }
        // (the host leaving: the first person still here hosts)
        if !was_bot && self.next.host_id == gone.id && !self.custom.m.nobody {
            // (a co-host first, custom.rs)
            let co = self.players.iter().find(|p| p.bot.is_none() && !p.spare && self.is_private && p.ext.key.as_ref().map_or(false, |k| self.custom.co_hosts.contains(k)));
            self.next.host_id = co.or_else(|| self.players.iter().find(|p| p.bot.is_none() && !p.spare)).map_or(0, |p| p.id);
        }
        // (indices held past this one move down; in gateBy this ball goes, gateKiller passes over a ball no longer in
        // the game; in a button's hold it stays as a ghost, room.ts buttonHolds' `by` keeping the Player)
        let down = |k: &mut usize| if *k > i && *k < GHOST { *k -= 1; };
        for v in self.gate_by.values_mut() {
            v.retain(|&k| k != i);
            v.iter_mut().for_each(down);
        }
        let ghost = GHOST + self.hold_ghosts.len();
        let mut held = false;
        for (v, _) in self.button_holds.values_mut() {
            for k in v.iter_mut() {
                if *k == i {
                    *k = ghost;
                    held = true;
                }
            }
            v.iter_mut().for_each(down);
        }
        if held {
            self.hold_ghosts.push((gone.id, gone.team));
        }
        if !was_bot && self.players.iter().any(|p| p.bot.is_none() && !p.spare) {
            self.balance_bots();
        }
    }
    /// Room.balanceBots for a CTF room: each side's bots up or down to the seats people leave (a public room fills
    /// to teamSize; a private one when its host has bots on), the newest bots leaving first; a bot standing in for a
    /// leaver (seathold.rs) holds its seat, never balanced away
    pub fn balance_bots(&mut self) { #[cfg(tb_test_acts)] if test_room::bots_held() { return; }
        // (a local game's scenario: its own bots, scenario.rs; never on a server)
        if self.scenario.is_some() {
            return self.scenario_balance();
        }
        // (the host's spare balls, whatever the bots: spares.rs)
        self.sync_spares();
        // (a sandbox: bots by its panel, sandbox.rs)
        if self.sandbox.is_some() {
            return self.sandbox_balance();
        }
        let size = self.team_size;
        // (the people seen this game: when more came, the peak of the smaller side, for bots off's stand-ins)
        let (red, blue) = (self.team_count(1, false), self.team_count(2, false));
        let n = &mut self.next;
        if red + blue > n.humans_seen {
            n.humans_at = self.tick;
        }
        n.humans_seen = red + blue;
        n.bot_peak = n.bot_peak.max(red.min(blue));
        let backfill_to = if n.bot_peak >= 3 { size.min(n.bot_peak) } else { 0 };
        let fill = !n.bots_off;
        let human_only = self.seats.human_only;
        // (fewer teams than before: green's and gold's balls rejoin the rest, fourteams.rs)
        self.fold_teams();
        // (a Party mini-game for everyone for themselves with one person: its own few bots, modebrain.rs)
        let alone = self.mini_alone_bots();
        // (egg-seats: an Eggball game in a Capture the flag or Any room fills to its line's size, eggline.rs)
        let fill_to = self.egg_fill(size);
        for team in self.team_list() {
            let humans = self.team_count(team, false);
            let stand = self.players.iter().filter(|p| p.bot.is_some() && p.team == team && p.ext.stand_key.is_some()).count();
            // (a public room: every seat while bots are on; voted off, stand-ins only for leavers of a 3 v 3 or
            // bigger; a people-only room, none till a "Bots on" vote)
            // (duels never get seat-filling bots: a lone player waits for an opponent; only a leaver's stand-in, duel.rs;
            // OFM does, as any public room: alone, you play a bot until someone joins)
            let want = if self.brain.as_ref().map_or(false, |l| l.away) || self.no_bots_here() { 0 } else if let Some(a) = alone { a.get(team as usize - 1).copied().unwrap_or(0).saturating_sub(stand) } else if self.duel.line && !self.duel.ofm && !self.is_private { 0 } else if self.is_private { if self.private_bots { size.saturating_sub(humans) } else { 0 } } else { (if fill { fill_to } else if human_only { 0 } else { backfill_to }).saturating_sub(humans) }.saturating_sub(stand);
            // (tether buddies aren't seat fillers: tether.rs)
            let mut bots: Vec<u8> = self.players.iter().filter(|p| p.bot.is_some() && p.team == team && p.ext.stand_key.is_none() && !p.tm.buddy).map(|p| p.id).collect();
            // (a ranked match: a bot carrying a flag stays till it caps or drops it, the others go first; once a second
            // the side is balanced again, rankedmatch.rs)
            let lr = self.lr_on();
            if lr {
                bots.sort_by_key(|&b| self.idx(b).map_or(true, |i| self.players[i].carrying < 0));
            }
            // (join-in-place, a game played: the person sitting down takes the calmest bot's ball where it is, and any
            // other bot over the seats goes calmest first, never a carrier before the rest; joinplace.rs)
            if bots.len() > want && self.in_place_on() {
                let seat = self.seats.in_place.filter(|&pid| self.idx(pid).map_or(false, |k| self.players[k].team == team));
                // (join-count: the ball that counted 3 2 1 for this seat is the one taken, while it is still one of these
                // bots; joincount.rs)
                let mut counted = seat.and_then(|pid| self.count_take_for(pid)).filter(|b| bots.contains(b));
                while bots.len() > want {
                    let Some((b, _)) = counted.take().map(|b| (b, true)).or_else(|| self.calm_pick(&bots)) else { break };
                    bots.retain(|&x| x != b);
                    match seat {
                        Some(pid) if self.seats.in_place == Some(pid) => {
                            self.seats.in_place = None;
                            self.take_bot_ball(pid, b);
                        }
                        _ => {
                            if let Some(i) = self.idx(b) {
                                self.remove_player(i);
                            }
                        }
                    }
                }
            }
            for k in (want..bots.len()).rev() {
                if let Some(i) = self.idx(bots[k]) {
                    if lr && self.players[i].carrying >= 0 {
                        continue;
                    }
                    self.remove_player(i);
                }
            }
            for _ in bots.len()..want {
                let name = self.bot_name();
                self.add_bot(team, &name);
            }
        }
    }
    /// Room.addBot's name: the first of the bots' names no ball has
    pub fn bot_name(&self) -> String {
        for n in BOT_NAMES {
            if !self.players.iter().any(|p| p.name == *n) {
                return n.to_string();
            }
        }
        format!("Bot {}", self.free_id())
    }
    /// room.ts quietSpawns: the spawns since `from` were everyone's at once (no flash)
    pub(crate) fn quiet_spawns(&mut self, from: usize) {
        let n = self.events.len();
        for e in self.events[from.min(n)..].iter_mut() {
            if let Event::Spawn { q, .. } = e {
                *q = true;
            }
        }
    }
    /// Room.resetGame for the field: scores, flags and powerups gone, everyone at a spawn (in order), no blocks, the
    /// orbs empty again with their next powerup picked, pads and bombs up, no button held
    fn reset_game(&mut self) {
        self.pause_off();
        // (portal-route: every Turn counter at 0: portalroute.rs)
        self.route_new_game();
        // (group-hold: a new game, a group's spent hold forgotten: groups.rs Hold)
        self.groups.holds.retain(|h| !h.over);
        if self.tick.saturating_sub(self.groups.reset_at) >= groups::GROUP_HOLD_TICKS {
            self.groups.held_used = 0;
        }
        self.groups.reset_at = self.tick;
        self.groups.held_last = self.groups.held_last.map(|_| self.tick);
        // (every cannon back on its first aim, cannon.rs cannon-keep)
        self.cannons_reset();
        // (Boost pads all up again, boost.rs; item pads too, nobody holding an item: items.rs)
        self.boost_reset();
        self.items_reset();
        // (TiltKeeper.reset: the floor level, every switch ready, tiltsw.rs)
        self.tilt_sw_reset();
        // (brittle platforms all whole, traps.rs grav-brittle; a map without any: nothing)
        self.brittle_reset();
        // (resetGame: a new game's rules untouched)
        self.admin.rules_touched = false;
        self.clear_checkpoints(cps::Who::All);
        let t = self.tick;
        // (each player's vote lines again, floods.rs)
        self.next.vote_said.clear();
        // (resetPuck, then resetMars: each mars ball back on its start spot, still)
        self.rally_reset();
        for m in self.mars.clone() {
            self.sim.set_transform(m.h, m.x, m.y, 0.0);
            self.sim.set_velocity(m.h, 0.0, 0.0);
            self.sim.set_angular_velocity(m.h, 0.0);
        }
        // (Eggball: the egg loose on its spot, egg.rs)
        self.egg_reset();
        self.score = [0, 0];
        self.score34 = [0, 0];
        self.hold = [0, 0];
        self.flag_lock = 0;
        self.carrier.clear();
        self.next.tracker = Default::default();
        self.rec_reset();
        for i in 0..self.players.len() {
            self.players[i].carrying = -1;
            for k in 0..POWERUPS.len() {
                if self.players[i].pu[k] > t {
                    self.events.push(Event::PuEnd { id: self.players[i].id, kind: k });
                }
            }
            self.players[i].pu = [0; 29];
            self.players[i].pu_at = [0; 29];
            // (a new game's stats: Good game may be said again)
            self.players[i].ext.gg_sent = false;
            self.players[i].ext.stats = Default::default();
            self.players[i].next_spawn = None;
            if self.players[i].team != 0 || self.players[i].ext.home.is_some() {
                let from = self.events.len();
                self.spawn(i);
                self.quiet_spawns(from);
            }
        }
        self.set_sitters(vec![]);
        self.pz.mines.clear();
        for fi in 0..self.feats.len() {
            match self.feats[fi].kind {
                FeatKind::Powerup => {
                    self.set_feat(fi, 0, t + self.phys.powerup_first);
                    self.choose_next(fi);
                }
                FeatKind::Boost | FeatKind::Bomb | FeatKind::Portal | FeatKind::Swappad => self.set_feat(fi, 1, 0),
                _ => {}
            }
        }
        self.button_holds.clear();
        self.hold_ghosts.clear();
        self.press_since.clear();
        self.gate_by.clear();
        // (the mode's lobby: infect.rs, trails.rs)
        self.infect_reset();
        self.trails_reset();
        self.knock_reset();
        self.mini_reset();
        self.race_reset();
        self.goal_reset();
        self.script_reset();
    }
    /// Room.overtimeJuke: in overtime a carrier gets Juke Juice (its own kept for after)
    fn overtime_juke(&mut self, i: usize) {
        let t = self.tick;
        let p = &self.players[i];
        if self.phase != PHASE_OVERTIME || p.carrying < 0 || !p.alive || !self.ot_rule("otJuke") {
            return;
        }
        if p.ot_juke_own.is_none() {
            let own = if p.pu[PU_GRIP] > t { p.pu[PU_GRIP] } else { 0 };
            self.players[i].ot_juke_own = Some(own);
        }
        let g = self.players[i].pu[PU_GRIP].max(t + self.phys.powerup_duration);
        self.players[i].pu[PU_GRIP] = g;
        self.events.push(Event::Pu { id: self.players[i].id, kind: PU_GRIP, rep: vec![] });
    }
    /// Room.endOvertimeJuke: the flag gone, overtime's Juke Juice goes (the holder's own back if it had time left)
    fn end_overtime_juke(&mut self, i: usize) {
        let Some(own) = self.players[i].ot_juke_own.take() else { return };
        let t = self.tick;
        if own > t {
            self.players[i].pu[PU_GRIP] = own;
        } else if self.players[i].pu[PU_GRIP] > t {
            self.players[i].pu[PU_GRIP] = 0;
            self.events.push(Event::PuEnd { id: self.players[i].id, kind: PU_GRIP });
        }
    }
    /// map.ts goalZoneTeam / homeZoneTeam: the end zone a team scores in, and the one it starts beside
    fn goal_zone_team(&self, team: u8) -> u8 {
        // (Eggball's second half: the sides switched, egg.rs egg_half_time)
        if self.score_in_own != self.egg_sides_switched() { team } else { 3 - team }
    }
    fn home_zone_team(&self, team: u8) -> u8 {
        if self.score_in_own != self.egg_sides_switched() { 3 - team } else { team }
    }
    /// broadcastTick's classic snapshot body (protocol.ts encodeSnapshot) for balls with no extras
    /// Room.step's last part: the state this tick left goes to the bot brain (BrainLink.tick)
    fn brain_tick(&mut self) {
        let Some(mut link) = self.brain.take() else { return };
        let bots = self.players.iter().filter(|p| p.bot.is_some() && p.team != 0).count();
        // (botBrain.ts botsWhere, the room always wanting its brain: keys fresh, the brain's; else, once the brain has
        // played and the room can't think for its bots (brain_busy: the Rust room never can), they leave the game
        // with a line, and come back when the brain's keys are fresh again)
        // (tb-rooms serve: a brain a little late, a network's jitter, holds the bots still a moment rather than sending
        // them away and back each time; they go once its keys are BRAIN.hold ticks old or its channel is gone)
        let window = if self.no_thinking { crate::brain::HOLD } else { crate::brain::STALE };
        // (a server room: no bot out, nothing to judge; the first bots out after that (a vote's, a leaver's stand-in) get
        // the window from when they came, not from the brain's last keys of minutes ago: else they were sent away at
        // once with "Bots left: server busy." and back a moment later, though the brain was fine. A Node room thinks for
        // its bots then, so its people never see it)
        if self.no_thinking && bots == 0 && !link.away {
            link.idle_at = self.tick;
        }
        let since = if self.no_thinking { link.last_from.max(link.idle_at as i64) } else { link.last_from };
        let fresh = link.ready && self.tick as i64 - since <= window as i64;
        let busy = (bots > 0 || link.away) && !fresh && self.brain_busy;
        link.waited = if bots > 0 && !fresh { link.waited + 1 } else { 0 };
        let used = link.ever_on || (self.no_thinking && link.waited >= NEVER_ANSWERED);
        let away = !fresh && if link.away { true } else { used && busy };
        if away != link.away {
            self.brain = Some(link);
            self.views = Some([self.state_json(), self.players_json(), self.stats_json()]);
            link = self.brain.take().unwrap();
        }
        if away && !link.away {
            link.away = true;
            self.brain = Some(link);
            self.bots_leave();
            link = self.brain.take().unwrap();
        } else if !away && link.away {
            link.away = false;
            self.brain = Some(link);
            self.balance_bots();
            link = self.brain.take().unwrap();
        }
        // (the bots counted before they left or came back, as BrainLink.tickInner counts them once)
        let live = matches!(self.phase, PHASE_COUNTDOWN | PHASE_PLAYING | PHASE_OVERTIME);
        let keep = bots > 0 || link.away || ((!self.is_private || self.private_bots) && live);
        // (BrainLink.plays: the brain thinks on capture the flag and neutral flag maps, and on Eggball's (eggbrain.rs);
        // on another mode's map its channel is shut)
        let keep = keep && !self.no_bots_here();
        // (the Sandbox played in the page wants the brain only while its bots play, the tutorial while its bot thinks,
        // scenario.rs; never on a server)
        let keep = keep && !self.scenario_brain_off();
        if !link.ready {
            // (no channel, or one still opening: nothing goes)
        } else if !keep {
            // (BrainLink shuts its channel: opened again, it sends the roster with the map and settings first)
            link.reset();
        } else {
            let roster: Vec<(u8, u8, &str, Option<String>)> = self.players.iter().filter(|p| p.team != 0).map(|p| (p.id, p.team, p.name.as_str(), p.bot.as_deref().map(|l| self.brain_bot_level(l)))).collect();
            // (the action key held: a mode's room, and Rally's, whose bots' kicks need a fresh press, botKick.ts)
            let mode_bits = self.brain_mode_sends() || self.rally_brain_ok();
            let think = if link.away { bots.max(1) } else { bots };
            let balls: Vec<crate::brain::BallState> = if think == 0 { Vec::new() } else { self.players.iter().filter(|p| p.team != 0).map(|p| {
                let (x, y, vx, vy) = if p.h >= 0 { let b = self.sim.body(p.h); (b.px, b.py, b.vx, b.vy) } else { (0.0, 0.0, 0.0, 0.0) };
                crate::brain::BallState { id: p.id, spare: p.spare, air: p.h >= 0 && self.sim.ground.as_ref().map_or(false, |g| g.air_of(p.h).z > 0.0), alive: p.alive && p.h >= 0, carrying: p.carrying, x, y, vx, vy, keys: p.keys, portal_lock: p.portal_lock, shield_until: p.shield_until, respawn_at: p.respawn_at, pu: { let mut a = [0; 27]; a.copy_from_slice(&p.pu[..27]); a }, portal_ready: p.pw.portal_ready, sling_ready: p.tm.sling_ready, frozen: if p.h >= 0 { p.frozen } else { 0 }, stun: if p.h >= 0 { p.stun } else { 0 }, action: mode_bits && p.h >= 0 && p.action, floor: if p.h >= 0 { p.pw.fl.floor } else { 0 } }
            }).collect() };
            let feat: Vec<(u32, u32)> = if think == 0 { Vec::new() } else { self.feats.iter().map(|f| (f.s, f.u)).collect() };
            let phase = ["countdown", "playing", "overtime", "ended", "warmup"][self.phase as usize];
            // (the egg after the item pads' block, eggbrain.rs; on a gravity map (Basketball) last, after the gravity block)
            link.tick(self.tick, think, &roster, self.volley_brain_def(), &self.settings, phase, self.phase_ends, self.score, &balls, &feat, None);
            if !matches!(link.out.last(), Some(crate::brain::Out::Bin(_))) {
                self.items_on();
                self.brain = Some(link);
                return;
            }
            // (a mode the brain plays: its block after the state, modebrain.rs)
            if self.brain_mode_sends() {
                link.mode_block(self.brain_mode_json());
            }
            // (item pads: who holds what and the pads, when it changed, items.rs; the brain adds the bots' item keys)
            if let Some(j) = self.items_brain_json() {
                link.items_block(j);
            }
            // (an Eggball or Frisbee map's egg: after the item pads, as the egg's tail on a map with pads, eggBrain.ts)
            if self.grav.is_none() {
                if let Some(e) = self.egg_wire(self.tick) {
                    link.append_block(&e);
                }
            }
            // (a gravity map the brain plays: every ball's gravity block, gravbrain.rs)
            if self.brain_grav_ok() {
                link.append_block(&self.grav_block());
            }
            // (Rally: the big ball and the kick clocks, rally.rs puck_block)
            if self.rally_brain_ok() {
                if let Some(b) = self.puck_block(self.tick) {
                    link.append_block(&b);
                }
            }
            // (a private neutral flag game's lock after a cap, while it lasts: last, brain.rs lock_block)
            link.lock_block(self.tick, self.flag_lock);
            // (Basketball's ball on a gravity map: after every other block)
            if self.grav.is_some() {
                if let Some(e) = self.egg_wire(self.tick) {
                    link.append_block(&e);
                }
            }
            // (crates on a map whose mode's block doesn't carry them: where the room has them, when they changed; the very
            // last block, brain.rs props_block)
            if self.props_brain_ok() {
                link.props_block(crate::room::runs::canon_json(&self.ct_props_x()));
            }
            // (a game with Thrusters and no mode block: each ball's heading, every state, after the crates: abilBrain.ts; before,
            // the brain's bots never used their Thrusters and flew into their own back wall)
            if !self.brain_mode_sends() && self.pz.ab.as_ref().is_some_and(|c| c.thrusters()) {
                link.append_block(&self.ab_heads());
            }
            // (each ball's powerup state while some ball is away from rest, the very last: powerBrain.ts; before, the brain's
            // bots never used Dash, Blink, Oil, Jet, Sitter, Grapple or Heavy, abilities.rs power_block)
            if let Some(b) = self.power_block(!self.brain_mode_sends()) {
                link.append_block(&b);
            }
            // (what the room keeps besides the balls' state while any of it is there, after the powerup state:
            // fieldsBrain.ts, fields.rs; before, the brain's bots never saw a cloaked enemy, a Sitter block, a mine, a
            // bodyguard or a neutral map ball)
            if let Some(b) = self.fields_block() {
                link.append_block(&b);
            }
        }
        self.brain = Some(link);
    }
    /// Room.botsLeave: the brain down and the room unable to think for them, the bots go (not a leaver's stand-in), one
    /// line says why; balanceBots brings them back once the brain is (botsReturn)
    fn bots_leave(&mut self) {
        let mut n = 0;
        while let Some(i) = self.players.iter().position(|p| p.bot.is_some() && p.ext.stand_key.is_none() && !p.tm.buddy && p.team != 0) {
            self.remove_player(i);
            n += 1;
        }
        if n > 0 {
            self.system("Bots left: server busy.", None);
        }
    }
    fn snapshot(&mut self) {
        // (Room.sendTick: the bots' emote dice seeded from Math.random once, the first tick's end, botEmotes.ts
        // ownDice; then the emotes due go out with the tick's events)
        if !self.dice_drawn {
            self.dice_drawn = true;
            let r = self.random();
            self.next.emotes.seed(r);
        }
        let _sn = crate::sendprof::t(crate::sendprof::SN_BOTS);
        self.bot_emote_tick();
        // (and now and then a line in chat: botchat.rs)
        self.bot_chat_tick();
        drop(_sn);
        // (Builder run's pieces block, its records chosen and the bodies snapped to them: buildpieces.rs)
        let bw = self.bp_wire();
        if let Some(p) = self.bp_mut() {
            p.wire = bw;
        }
        let _sn = crate::sendprof::t(crate::sendprof::SN_BODY);
        self.snapshot_body();
        // (the contraptions' props block, last: contraptions.rs)
        self.ct_snap();
        drop(_sn);
        let _sn = crate::sendprof::t(crate::sendprof::SN_VIEW);
        // (what each viewer is not sent: viewfilter.rs; Cloak's balls and events, cloak.rs)
        self.view_filter_tick();
        self.cloak_view();
        drop(_sn);
        let _sn = crate::sendprof::t(crate::sendprof::SN_AIM);
        // (teammates' aims passed on, each team's block: teamaim.rs)
        self.team_aim_tick();
        drop(_sn);
        let _sn = crate::sendprof::t(crate::sendprof::SN_REST);
        self.your_net_tick();
        // (the players list went out changed: each voice member's list again, voice.rs)
        self.voice_tick();
        self.highlights_tick();
        // (a private room's clears for publishing, after the send with this tick's events: clears.rs)
        self.clears_flush();
        // (what the brain's tick does to the room, bots leaving or back, goes out with the next tick's events, as the
        // TypeScript room's BrainLink.tick runs after its sendTick)
        self.last_step_events = self.events.len();
        drop(_sn);
        if !self.brain_now {
            let _sn = crate::sendprof::t(crate::sendprof::SN_BRAIN);
            self.brain_tick();
        }
    }
    /// (brain_now) the state the last step left, and what came since, to the brain before this step's inputs: room.ts
    /// step's brainNow tick
    pub fn brain_tick_now(&mut self) {
        self.brain_tick();
    }
    /// the state, players list and scoreboard this tick sends (as its snapshot left them)
    pub fn tick_state(&self) -> Value {
        self.views.as_ref().map_or_else(|| self.state_json(), |v| v[0].clone())
    }
    pub fn tick_players(&mut self) -> Value {
        if let Some(v) = &self.views {
            return v[1].clone();
        }
        self.players_json()
    }
    /// tick_state as JSON text appended to `out` (TickOut, every tick: no tree of values)
    pub fn tick_state_into(&self, out: &mut Vec<u8>) {
        match &self.views {
            Some(v) => serde_json::to_writer(out, &v[0]).expect("a JSON value"),
            None => self.state_write(out),
        }
    }
    /// tick_state as JSON text (the same bytes as its Display)
    pub fn tick_state_text(&self) -> String {
        let mut out = Vec::with_capacity(512);
        self.tick_state_into(&mut out);
        String::from_utf8(out).expect("the state's text")
    }
    /// tick_state as the tree of values it was built as before state_write (send-check's reference)
    #[cfg(any(test, feature = "send-check"))]
    pub fn tick_state_ref(&self) -> Value {
        self.views.as_ref().map_or_else(|| self.state_json_ref(), |v| v[0].clone())
    }
    /// tick_players_text appended to `out` (TickOut, every tick)
    pub fn tick_players_into(&mut self, out: &mut Vec<u8>) {
        match &self.views {
            Some(v) => serde_json::to_writer(out, &v[1]).expect("a JSON value"),
            None => self.players_into(out),
        }
    }
    /// tick_players' list as values built as before players_text (send-check's reference)
    #[cfg(any(test, feature = "send-check"))]
    pub fn tick_players_ref(&mut self) -> Value {
        if let Some(v) = &self.views {
            return v[1].clone();
        }
        self.players_ref()
    }
    /// tick_players as JSON text (what TickOut compares and sends each tick), written straight out
    pub fn tick_players_text(&mut self) -> String {
        if let Some(v) = &self.views {
            return crate::session::json_text(&v[1]);
        }
        self.players_text()
    }
    pub fn tick_stats(&self) -> Value {
        self.views.as_ref().map_or_else(|| self.stats_json(), |v| v[2].clone())
    }
    /// the events this tick sent (the rest came after its snapshot: the next tick's)
    pub fn tick_events(&self) -> &[Event] {
        &self.events[..self.last_step_events.min(self.events.len())]
    }
    /// Room.sendTick's highlights (the tick's snapshot and events) and, an end + 1.5 s, the clips out, the end
    /// screen lasting long enough to watch them (each at full speed and 1.5 s more, 14 s more in all, up to 85 s)
    fn highlights_tick(&mut self) {
        use crate::highlights::Ev;
        let evs: Vec<Ev> = self.events.iter().filter_map(|e| match e {
            Event::Grab { id, .. } => Some(Ev::Grab(*id)),
            Event::Pop { id, by, cause } => Some(Ev::Pop(*id, *by, matches!(*cause, "tag" | "hunter" | "gate" | "stomp"))),
            Event::Cap { id, .. } => Some(Ev::Cap(*id)),
            _ => None,
        }).collect();
        let ev_json: Vec<String> = self.events.iter().filter_map(event_json).collect();
        let feats: Vec<(u32, u32)> = self.feats.iter().enumerate().map(|(i, f)| (self.feat_wire(i, f.s), f.u)).collect();
        let phase = ["countdown", "playing", "overtime", "ended", "warmup"][self.phase as usize];
        let st = format!("{{\"phase\":\"{phase}\",\"score\":[{},{}],\"phaseEnds\":{}}}", self.score[0], self.score[1], self.phase_ends);
        // (Eggball: the state carries the egg's, and a new holder, throw or egg phase is a change too: egg.rs)
        let (st, sig) = match self.eggs.egg.as_ref() {
            Some(e) => (format!("{},\"egg\":{}}}", &st[..st.len() - 1], e.st.json()), format!("{st}{}", e.st.sig())),
            None => (st.clone(), st),
        };
        // (the game's last tick counts too: its winning cap)
        let counting = self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME || (self.phase == PHASE_ENDED && self.tick == self.end_tick);
        // (a clip cut this tick carries the players list, playerInfos, as it is now)
        let pj = if self.highlights.cut_due(self.tick) { self.players_text() } else { String::new() };
        let names: Vec<(u8, String, bool, u8)> = self.players.iter().map(|p| (p.id, p.name.clone(), p.bot.is_some(), p.team)).collect();
        let name = |id: u8| names.iter().find(|p| p.0 == id).map(|p| p.1.clone()).unwrap_or_default();
        let is_bot = |id: u8| names.iter().find(|p| p.0 == id).map_or(false, |p| p.2);
        let players = || pj.clone();
        let map_id = self.map_def["id"].as_str().unwrap_or("").to_string();
        let body = std::mem::take(&mut self.body);
        self.highlights.tick(self.tick, &body, &evs, ev_json, &feats, st, sig, counting, &name, &is_bot, &players, &map_id);
        self.body = body;
        if self.potg_at != 0 && self.tick >= self.potg_at {
            self.potg_at = 0;
            let top = &self.highlights.top;
            if !top.is_empty() {
                let clips: Vec<String> = top.iter().rev().map(|c| c.json()).collect();
                self.potg_out = Some(format!("{{\"t\":\"potg\",\"clips\":[{}]}}", clips.join(",")));
                let watch: f64 = top.iter().map(|c| (c.last as f64 - c.first as f64).max(0.0) + 90.0).sum();
                let end = (self.tick as f64 + watch + 14.0 * 60.0).min(self.end_tick as f64 + 85.0 * 60.0);
                if self.phase == PHASE_ENDED && !self.next.chill.on && !self.next.wait_go && end > self.phase_ends as f64 {
                    self.phase_ends = js_round(end) as u32;
                }
            }
        }
    }
    /// player `i` is a ball the snapshot carries (broadcastTick's balls in play: not a spectator, made; a neutral map
    /// ball is one): what keys ahead may tell of (keysahead.rs for_seat)
    pub fn in_snapshot(&self, i: usize) -> bool {
        let p = &self.players[i];
        (p.team != 0 || p.ext.home.is_some()) && p.h >= 0
    }
    fn snapshot_body(&mut self) {
        let t = self.tick;
        // each ball's flags (broadcastTick: alive, the flag it carries, its powerups, and ballFlags' powerup bits and
        // Space action code from bit 8 up), whether it has the 7-byte extra block, and its Slow-mo entry
        // (broadcastTick: the balls in play; a spectator, or a ball not yet made, isn't one; a neutral map ball is)
        let inc: Vec<usize> = (0..self.players.len()).filter(|&i| self.in_snapshot(i)).collect();
        let mut recs: Vec<(u32, bool, Option<(u8, u8)>)> = vec![];
        // (a ball in the air: BF_AIR and its height block, z and vz, air.rs)
        let mut airs: Vec<Option<(f64, f64)>> = vec![];
        // (a gravity map's powerups on a live ball: the piece block with gpWire after it, gravity.rs)
        let gps: Vec<u16> = inc.iter().map(|&i| self.gp_wire(i)).collect();
        // (a live ball off the ground, a multi-layer map's: the piece block with its floor, layers.rs)
        // (and a loop's lane on a gravity map: the layer's bits 3-4, gpieces.rs)
        let lys: Vec<u8> = inc.iter().map(|&i| if self.players[i].alive { self.floor_of(i) | (self.players[i].gj.track << 3) } else { 0 }).collect();
        // (the Heavy block's entry: ticks of heavy left while it holds one, and heavy now; live balls only)
        let mut heavies: Vec<Option<(u8, u8)>> = vec![];
        for &i in &inc {
            let p = &self.players[i];
            let mut flags: u32 = if p.alive { BF_ALIVE as u32 } else { 0 };
            let up = if p.alive && self.flying(i) { self.sim.ground.as_ref().map(|g| { let a = g.air_of(p.h); (a.z, a.vz) }) } else { None };
            if up.is_some() {
                flags |= BF_AIR as u32;
            }
            airs.push(up);
            if p.carrying >= 0 {
                let ft = self.flags.iter().find(|f| f.fi == p.carrying).map(|f| f.team).unwrap_or(0);
                flags |= if ft == 1 { BF_RED_FLAG as u32 } else if ft == 2 { BF_BLUE_FLAG as u32 } else { 8 };
            }
            let mut slow = None;
            // (a popped ball shows none of its powerups)
            if p.alive {
                if p.pu[PU_GRIP] > t {
                    flags |= 16;
                }
                if p.pu[PU_BLAST] > t {
                    flags |= 32;
                }
                if p.pu[PU_HUNTER] > t {
                    flags |= 64;
                }
                // (powers.ts PU_FLAG: Shock shows as a bomb; the action code at bit 26, its fourth bit at 31)
                if p.pu[PU_SHOCK] > t {
                    flags |= 32;
                }
                if p.pu[PU_FREEZE] > t {
                    flags |= 32 | (1 << 9);
                }
                if p.frozen > 0 {
                    flags |= 1 << 30;
                }
                if p.pu[PU_DASH] > t {
                    flags |= (1 << 14) | (p.dash.min(3) << 22);
                }
                if p.pu[PU_OIL] > t {
                    flags |= 1 << 19;
                }
                // (and the other extra powerups' flags, powers.rs)
                flags |= self.pu_flags(i);
                let act = self.act(i);
                flags |= ((act & 7) << 26) | if act & 8 != 0 { 1 << 31 } else { 0 };
                if p.stun > 0 {
                    flags |= 1 << 8;
                }
                if p.slow > 0 || p.pu[PU_SLOWMO] > t {
                    let (sl, sh) = (p.slow.min(255) as u8, (p.pu[PU_SLOWMO] > t) as u8);
                    if sl != 0 || sh != 0 {
                        slow = Some((sl, sh));
                    }
                }
            }
            let hv = if p.alive { (if p.pu[powers::PU_HEAVY] > t { p.pw.hvy.min(255) as u8 } else { 0 }, p.pw.hv_on as u8) } else { (0, 0) };
            heavies.push((hv.0 != 0 || hv.1 != 0).then_some(hv));
            let ext = flags >> 8 != 0 || (p.alive && (p.stun > 0 || p.frozen > 0 || p.dash_cd > 0 || p.oil > 0 || p.oily > 0 || p.hz.lock > 0));
            recs.push((flags, ext, slow));
        }
        // (then Rally's big ball, PUCK_ID: rally.rs; the mars balls: MARS_ID0 + their index, alive, where they are)
        // (and the loose egg: egg.rs; then the mode's own, Hockey's puck: hockey.rs)
        let egg = self.egg_snap();
        let puck = self.rally_snap();
        // (the mode's ball: Hockey's puck as PUCK_ID, hockey.rs; Volleyball's as EGG_ID, volley.rs)
        // (and Boostball's big ball as PUCK_ID, in the air with its height: boostball.rs)
        let mode_puck = self.hockey_snap().map(|s| (rally::PUCK_ID, s, None)).or_else(|| self.volley_snap().map(|s| (egg::EGG_ID, s, None))).or_else(|| self.bb_snap().map(|(s, up)| (rally::PUCK_ID, s, up)));
        // (and Dungeon's foes, after them: the mode's snaps, dungeon.rs)
        let foes = self.dg_snaps();
        let n = inc.len() + puck.is_some() as usize + self.mars.len() + egg.is_some() as usize + mode_puck.is_some() as usize + foes.len();
        let extras = recs.iter().filter(|r| r.1).count();
        let slows = recs.iter().filter(|r| r.2.is_some()).count();
        let ups = airs.iter().filter(|a| a.is_some()).count() + mode_puck.as_ref().map_or(0, |m| m.2.is_some() as usize);
        // (a ball in or just out of a cannon: its piece fields, cannon.rs)
        let cws: Vec<Option<[u8; 6]>> = inc.iter().zip(lys.iter()).map(|(&i, &l)| self.cannon_wire(i, l)).collect();
        let pieces = (0..inc.len()).filter(|&k| gps[k] != 0 || lys[k] != 0 || cws[k].is_some()).count();
        let cnb = self.cannon_block(&inc, &lys);
        // (the cannons' kept aims, cannon.rs cannon-keep)
        let cab = self.cannon_aim_block();
        let gpn = gps.iter().filter(|g| **g != 0).count();
        let hvs = heavies.iter().filter(|a| a.is_some()).count();
        self.body.clear();
        // (the mode's tagged block after the Slow-mo block: Wisp's spirit, wisp.rs)
        let mtg = self.wisp_block().map(|a| a.to_vec()).or_else(|| self.bp_mut().and_then(|p| p.wire.take()));
        // (Boost: every ball's meter, the first tagged block: boost.rs)
        let bst = self.boost_block();
        // (Rocket's gauge and Spin dash's charge, after the boost block: spinrocket.rs)
        let srb = self.sr_block();
        // (an arena with a ceiling: every live ball's surface, height and climb, after the boost block: shell.rs)
        let shb = self.shell_block(None);
        // (Arrows: aims while drawing and hit points, the last tagged block: arrows.rs)
        let arg = self.arrows_block();
        // (item pads: each ball's item, after the mode's block: items.rs)
        let itg = self.items_block();
        // (Box movement's shape block, after the item block: boxy.rs)
        let sht = self.shape_block();
        // (the abilities' block after the balls, abilities.rs)
        let abb = self.ab_block();
        // (the air jumps block, SNAP_AJ_MARK, the last tagged block: j3_aj_block)
        let ajb = self.j3_aj_block(&inc, &airs);
        // (the extra keys block, SNAP_XK_MARK: each ball holding a key from KEY_JUMP up, its keys >> 7)
        let xks: Vec<(u8, u8)> = inc.iter().filter_map(|&pi| { let p = &self.players[pi]; (p.keys >= 1 << SNAP_XK_SHIFT).then(|| (p.id, ((p.keys & SNAP_KEYS) >> SNAP_XK_SHIFT) as u8)).filter(|x| x.1 != 0) }).collect();
        self.body.resize(SNAP_HEADER + n * SNAP_BALL + ups * SNAP_AIR + extras * 7 + pieces * 7 + gpn * 2 + if slows > 0 { 3 + 3 * slows } else { 0 } + if hvs > 0 { 3 + 3 * hvs } else { 0 } + cnb.as_ref().map_or(0, |b| 3 + b.len()) + cab.as_ref().map_or(0, |b| 3 + b.len()) + bst.as_ref().map_or(0, |b| 3 + b.len()) + srb.as_ref().map_or(0, |b| 3 + b.len()) + shb.as_ref().map_or(0, |b| 3 + b.len()) + mtg.as_ref().map_or(0, |m| m.len()) + itg.as_ref().map_or(0, |b| 3 + b.len()) + sht.as_ref().map_or(0, |b| 3 + b.len()) + arg.as_ref().map_or(0, |a| 3 + a.len()) + abb.as_ref().map_or(0, |a| 3 + a.len()) + if xks.is_empty() { 0 } else { 3 + 2 * xks.len() } + ajb.as_ref().map_or(0, |a| 3 + a.len()), 0);
        let b = &mut self.body;
        b[0] = 2;
        b[1..5].copy_from_slice(&t.to_le_bytes());
        b[9] = n as u8;
        let mut o = SNAP_HEADER;
        for (k, &pi) in inc.iter().enumerate() {
                let p = &self.players[pi];
            let (flags, ext, _) = recs[k];
            let s = &self.sim.bodies[p.h as usize];
            let shield = (p.carrying >= 0 && p.shield_until > t) || p.swap_safe > t;
            b[o] = p.id;
            b[o + 1] = (flags & 0xff) as u8;
            b[o + 2..o + 6].copy_from_slice(&(s.px as f32).to_le_bytes());
            b[o + 6..o + 10].copy_from_slice(&(s.py as f32).to_le_bytes());
            b[o + 10..o + 14].copy_from_slice(&(s.vx as f32).to_le_bytes());
            b[o + 14..o + 18].copy_from_slice(&(s.vy as f32).to_le_bytes());
            b[o + 18] = ((p.keys & SNAP_KEYS_LOW) as u8) | if shield { BK_SHIELD } else { 0 } | if ext { 0x40 } else { 0 } | if gps[k] != 0 || lys[k] != 0 || cws[k].is_some() { 0x20 } else { 0 };
            b[o + 19..o + 23].copy_from_slice(&(s.w as f32).to_le_bytes());
            o += SNAP_BALL;
            if let Some((z, vz)) = airs[k] {
                b[o..o + 4].copy_from_slice(&(z as f32).to_le_bytes());
                b[o + 4..o + 8].copy_from_slice(&(vz as f32).to_le_bytes());
                o += SNAP_AIR;
            }
            if ext {
                // (flags >>> 8 in three bytes, then frozen, stun, lock and the dash rest)
                b[o..o + 3].copy_from_slice(&(flags >> 8).to_le_bytes()[..3]);
                b[o + 3] = if p.alive { p.frozen.min(255) as u8 } else { 0 };
                b[o + 4] = if p.alive { p.stun.min(255) as u8 } else { 0 };
                let oily = if p.alive { (p.oily.min(255) & 15) as u8 } else { 0 };
                let oilc = if p.alive { (p.oil.min(255) & 3) as u8 } else { 0 };
                // (and a shock floor's rearm, traps.rs: never past 31)
                b[o + 5] = (if p.alive { p.hz.lock.min(31) as u8 } else { 0 }) | ((oily >> 3) << 5) | (oilc << 6);
                b[o + 6] = (if p.alive { p.dash_cd.min(31) as u8 } else { 0 }) | ((oily & 7) << 5);
                o += 7;
            }
            if gps[k] != 0 || lys[k] != 0 || cws[k].is_some() {
                // (the piece block: its layer, no cannon or rest here, the layer byte's top bit saying gpWire follows)
                b[o] = (lys[k] & 0x7f) | if gps[k] != 0 { 0x80 } else { 0 };
                if let Some(cw) = cws[k] {
                    b[o + 1..o + 7].copy_from_slice(&cw);
                }
                o += 7;
                if gps[k] != 0 {
                    b[o..o + 2].copy_from_slice(&gps[k].to_le_bytes());
                    o += 2;
                }
            }
        }
        if let Some((x, y, vx, vy, pw)) = puck {
            b[o] = rally::PUCK_ID;
            b[o + 1] = BF_ALIVE;
            b[o + 2..o + 6].copy_from_slice(&(x as f32).to_le_bytes());
            b[o + 6..o + 10].copy_from_slice(&(y as f32).to_le_bytes());
            b[o + 10..o + 14].copy_from_slice(&(vx as f32).to_le_bytes());
            b[o + 14..o + 18].copy_from_slice(&(vy as f32).to_le_bytes());
            b[o + 18] = 0;
            b[o + 19..o + 23].copy_from_slice(&(pw as f32).to_le_bytes());
            o += SNAP_BALL;
        }
        for (k, m) in self.mars.iter().enumerate() {
            let s = &self.sim.bodies[m.h as usize];
            b[o] = crate::mars::MARS_ID0 + k as u8;
            b[o + 1] = BF_ALIVE;
            b[o + 2..o + 6].copy_from_slice(&(s.px as f32).to_le_bytes());
            b[o + 6..o + 10].copy_from_slice(&(s.py as f32).to_le_bytes());
            b[o + 10..o + 14].copy_from_slice(&(s.vx as f32).to_le_bytes());
            b[o + 14..o + 18].copy_from_slice(&(s.vy as f32).to_le_bytes());
            b[o + 18] = 0;
            b[o + 19..o + 23].copy_from_slice(&(s.w as f32).to_le_bytes());
            o += SNAP_BALL;
        }
        if let Some((id, x, y, vx, vy, w)) = egg {
            b[o] = id;
            b[o + 1] = BF_ALIVE;
            b[o + 2..o + 6].copy_from_slice(&(x as f32).to_le_bytes());
            b[o + 6..o + 10].copy_from_slice(&(y as f32).to_le_bytes());
            b[o + 10..o + 14].copy_from_slice(&(vx as f32).to_le_bytes());
            b[o + 14..o + 18].copy_from_slice(&(vy as f32).to_le_bytes());
            b[o + 18] = 0;
            b[o + 19..o + 23].copy_from_slice(&(w as f32).to_le_bytes());
            o += SNAP_BALL;
        }
        if let Some((id, (x, y, vx, vy, w), up)) = mode_puck {
            b[o] = id;
            b[o + 1] = BF_ALIVE | if up.is_some() { BF_AIR } else { 0 };
            b[o + 2..o + 6].copy_from_slice(&(x as f32).to_le_bytes());
            b[o + 6..o + 10].copy_from_slice(&(y as f32).to_le_bytes());
            b[o + 10..o + 14].copy_from_slice(&(vx as f32).to_le_bytes());
            b[o + 14..o + 18].copy_from_slice(&(vy as f32).to_le_bytes());
            b[o + 18] = 0;
            b[o + 19..o + 23].copy_from_slice(&(w as f32).to_le_bytes());
            o += SNAP_BALL;
            if let Some((z, vz)) = up {
                b[o..o + 4].copy_from_slice(&(z as f32).to_le_bytes());
                b[o + 4..o + 8].copy_from_slice(&(vz as f32).to_le_bytes());
                o += SNAP_AIR;
            }
        }
        for &(id, x, y, vx, vy, w, keys) in &foes {
            b[o] = id;
            b[o + 1] = BF_ALIVE;
            b[o + 2..o + 6].copy_from_slice(&(x as f32).to_le_bytes());
            b[o + 6..o + 10].copy_from_slice(&(y as f32).to_le_bytes());
            b[o + 10..o + 14].copy_from_slice(&(vx as f32).to_le_bytes());
            b[o + 14..o + 18].copy_from_slice(&(vy as f32).to_le_bytes());
            b[o + 18] = keys;
            b[o + 19..o + 23].copy_from_slice(&(w as f32).to_le_bytes());
            o += SNAP_BALL;
        }
        // the abilities' block (SNAP_AB_MARK, abSnapBlock)
        if let Some(a) = abb {
            b[o] = 0xab;
            b[o + 1..o + 3].copy_from_slice(&(a.len() as u16).to_le_bytes());
            b[o + 3..o + 3 + a.len()].copy_from_slice(&a);
            o += 3 + a.len();
        }
        if !xks.is_empty() {
            b[o] = 0xb7;
            b[o + 1..o + 3].copy_from_slice(&((2 * xks.len()) as u16).to_le_bytes());
            o += 3;
            for (id, x) in &xks {
                b[o] = *id;
                b[o + 1] = *x;
                o += 2;
            }
        }
        // the Slow-mo block (SNAP_SLOW_MARK): each ball slowed or holding one
        if slows > 0 {
            b[o] = 0xb3;
            b[o + 1..o + 3].copy_from_slice(&((3 * slows) as u16).to_le_bytes());
            o += 3;
            for (k, &pi) in inc.iter().enumerate() {
                let p = &self.players[pi];
                if let Some((sl, sh)) = recs[k].2 {
                    b[o] = p.id;
                    b[o + 1] = sl;
                    b[o + 2] = sh;
                    o += 3;
                }
            }
        }
        // the Heavy block (SNAP_HEAVY_MARK): each ball holding a Heavy or heavy now
        if hvs > 0 {
            b[o] = 0xb4;
            b[o + 1..o + 3].copy_from_slice(&((3 * hvs) as u16).to_le_bytes());
            o += 3;
            for (k, &pi) in inc.iter().enumerate() {
                if let Some((n, on)) = heavies[k] {
                    b[o] = self.players[pi].id;
                    b[o + 1] = n;
                    b[o + 2] = on;
                    o += 3;
                }
            }
        }
        // the cannon block (SNAP_CANNON_MARK, cannon.rs)
        if let Some(a) = cnb {
            b[o] = cannon::SNAP_CANNON_MARK;
            b[o + 1..o + 3].copy_from_slice(&(a.len() as u16).to_le_bytes());
            b[o + 3..o + 3 + a.len()].copy_from_slice(&a);
            o += 3 + a.len();
        }
        // the cannon aim block (SNAP_CANNON_AIM_MARK, cannon.rs cannon-keep)
        if let Some(a) = cab {
            b[o] = cannon::SNAP_CANNON_AIM_MARK;
            b[o + 1..o + 3].copy_from_slice(&(a.len() as u16).to_le_bytes());
            b[o + 3..o + 3 + a.len()].copy_from_slice(&a);
            o += 3 + a.len();
        }
        if let Some(a) = bst {
            b[o] = boost::SNAP_BOOST_MARK;
            b[o + 1..o + 3].copy_from_slice(&(a.len() as u16).to_le_bytes());
            b[o + 3..o + 3 + a.len()].copy_from_slice(&a);
            o += 3 + a.len();
        }
        if let Some(a) = srb {
            b[o] = spinrocket::SNAP_SR_MARK;
            b[o + 1..o + 3].copy_from_slice(&(a.len() as u16).to_le_bytes());
            b[o + 3..o + 3 + a.len()].copy_from_slice(&a);
            o += 3 + a.len();
        }
        if let Some(a) = shb {
            b[o] = shell::SNAP_SHELL_MARK;
            b[o + 1..o + 3].copy_from_slice(&(a.len() as u16).to_le_bytes());
            b[o + 3..o + 3 + a.len()].copy_from_slice(&a);
            o += 3 + a.len();
        }
        if let Some(m) = mtg {
            b[o..o + m.len()].copy_from_slice(&m);
            o += m.len();
        }
        if let Some(a) = itg {
            b[o] = items::SNAP_ITEM_MARK;
            b[o + 1..o + 3].copy_from_slice(&(a.len() as u16).to_le_bytes());
            b[o + 3..o + 3 + a.len()].copy_from_slice(&a);
            o += 3 + a.len();
        }
        if let Some(a) = sht {
            b[o] = boxy::SNAP_SHAPE_MARK;
            b[o + 1..o + 3].copy_from_slice(&(a.len() as u16).to_le_bytes());
            b[o + 3..o + 3 + a.len()].copy_from_slice(&a);
            o += 3 + a.len();
        }
        if let Some(a) = arg {
            b[o] = arrows::SNAP_ARROW_MARK;
            b[o + 1..o + 3].copy_from_slice(&(a.len() as u16).to_le_bytes());
            b[o + 3..o + 3 + a.len()].copy_from_slice(&a);
            o += 3 + a.len();
        }
        if let Some(a) = ajb {
            b[o] = SNAP_AJ_MARK;
            b[o + 1..o + 3].copy_from_slice(&(a.len() as u16).to_le_bytes());
            b[o + 3..o + 3 + a.len()].copy_from_slice(&a);
        }
    }
}
// (adapt-03: a move onto WebTransport landing on each game event, against a control: move_events_test.rs)
#[cfg(test)]
#[path = "move_events_test.rs"]
mod move_events_test;
// (the test build of the room's module only, scripts/room-wasm.mjs ensure-test: tb-rooms and room_rs.wasm never set the cfg)
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room.rs"] pub mod test_room;
