//! Multi-layer maps (MapDef.layers: floors and planes stacked over the ground) as the Node room plays them.
//! - The map (map.ts parseLayered, layerDef, fitLayerRows): each layer parsed on its own from its own tiles and its
//!   LAYER_FIELDS (the map's other rules shared), its features after the ground's (tiles, then the ground's spawn
//!   areas) tagged with their layer; buttons and portals joined across layers by [x, y, layer] cells (resolveLinks:
//!   links, portal pairs, one-way trips and their weights, a trip's layer its exit's). Each layer keeps its own grid and
//!   byCell (a View); the room's own grid and by_cell are the ground's.
//! - The world (physics.ts createWorld): each layer in turn its walls body (traced loops, wall pieces' outlines, drawn
//!   walls), lips body, one-way body, then its bumper posts and button walls in feature order; every shape made for a
//!   layer is solid only for balls on that floor (tagFloor's lm mask, kept in sim.rs `floors`); then the stairs' back
//!   edges on one body (stairWalls: an edge each, solid for its low floor only, none for a stair to or from a plane).
//! - The pre-solve (physics.ts): balls on different floors pass; a wall shape outside a ball's floor lets it through
//!   (a dynamic body with no floor of its own is on the ground); the wall's material is the tile on the ball's floor.
//! - A ball's floor (BallPower.layer, Pw.fl): the ground at a pop (resetPower), its spot's layer at a spawn, a portal's
//!   exit layer, and the stairs (stepWorld's stairsBefore and stairsAfter: crossing a stair's middle line its way up,
//!   or back the other way down, where the whole ball fits on the other floor, fitsOn, STAIR_SLOP).
//! - The room: balls meet (touch, tag, bump, the magnets' pull) only on one floor; a ball's tiles are its floor's
//!   (tileRules, ice and mud, team tiles); spawns pick per layer (pickSpawn, spawnClear, clearSpot, unstack); every push
//!   (pops, bombs, a Rolling Bomb, a portal's shove) and every Freeze, Shock and Slow-mo reach only their own floor; a
//!   ball that changed floor meets whoever it already overlaps there (Player.floorWas); a hook holds only its floor's
//!   walls; the snapshot's piece block carries the floor (protocol.ts BK_PIECE); spawnAt events their spot's layer.
//! - Bots: they think in the bot brain as on any flag map; each ball's floor rides the brain's state (brain.rs, the ball
//!   record's floor byte: botBrainWire.ts), so the brain's copy has every ball on its floor and its bots route over the
//!   layers as a Node room's do (scripts/layers-brain-same-test.ts). Feat brain-layers.
//! rotations.rs playable lets a layered map in only when every layer uses what is ported here (`playable`), and its
//! powerups only `LAYER_PU`.
use super::*;
use crate::sim::{Body as SimBody, Kind, Mats, ShapeInfo};
use std::collections::HashMap;

/// map.ts MAX_LAYERS: the ground and three more
pub const MAX_LAYERS: usize = 4;
/// mapLayers.ts STAIR_SLOP
const STAIR_SLOP: f64 = 0.03;
/// map.ts LAYER_FIELDS: the per-tile settings each layer keeps its own of
const LAYER_FIELDS: [&str; 17] = ["signs", "holes", "conveyorSpeed", "tileTeam", "bumperKick", "wallMat", "pieceOpts", "shapes", "drawn", "wallStyle", "portalRest", "tileRest", "puPick", "puRotate", "buttonHold", "spawnOpts", "traps"];
/// the LAYER_FIELDS played on a layer (the rest must be empty): signs and wallStyle are looks; drawn as drawn.rs plays it
/// (conveyorSpeed: a layer's belts' speeds, belts.rs; holes: its holes' strengths and reach, holes.rs; traps: its
/// hazards' settings, trapslayers.rs)
/// (custom-layer-keys: puRotate, a layer's rotating orbs, purules.rs; bumperKick, its bumper posts' kicks, bumpers.rs)
pub const LAYER_KEYS: [&str; 19] = ["traps", "holes", "conveyorSpeed", "kind", "name", "tiles", "signs", "wallStyle", "tileTeam", "wallMat", "pieceOpts", "shapes", "portalRest", "tileRest", "puPick", "buttonHold", "spawnOpts", "puRotate", "bumperKick"];
/// the map's own fields a layered map may set (what build_layered builds and the room reads; the looks only; its own
/// game, custom.rs's): any other set keeps it out, whatever rotations.rs reads on a map with one layer
/// (objects: the free objects freeobjs.rs plays and item pads, on any layer: obj_ok; traps and tracks: the hazards'
/// settings and tracks, each on its layer, trapslayers.rs)
/// (contraptions: props on any floor, contraptions.rs map_ok, ctlayers.rs)
/// (custom-layer-keys: the ground's rotating orbs and bumper kicks, spawn tiles' radius and weight on every layer,
/// unclaimed orbs changing, Team sling, Tethers, Jump (a flat map's air on every floor, jump.rs), course timed runs and
/// mode pieces, as rotations.rs reads each on a capture the flag or neutral flag map)
/// (custom-layer-abilities: a custom game's set of abilities, abilities.rs)
/// (custom-layer-goal: Reach the goal's settings, goal.rs; its goals and coins are marks, by place, any floor)
/// (custom-layer-tilt: the floor's timed tilt, mini4.rs tilt_push: every ball on any floor pushed alike, as physics.ts
/// tiltPush, floor-blind)
/// (custom-layer-grav-minis: viewZoom, Heavyweights' camera, a look the room never reads, rotations.rs LOOKS; map-view:
/// view, a map's best view, the same; world-door: doors, the same)
/// (custom-layer-boost: Boost and Boost that never runs out, boost.rs: the meter and the push floor-blind, as boost.ts;
/// and a player's home, MapDef.place, a look the pages draw: rotations.rs KEYS)
/// (custom-layer-shell: an arena with a ceiling, MapDef.shell, shell.rs built over every layer as createWorld binds it
/// for any map; and terrain, which neither room plays on a map with layers, terrain.ts terrainOf)
const MAP_KEYS: [&str; 75] = ["padInstant", "shell", "terrain", "boost", "boostInf", "place", "viewZoom", "view", "doors", "tilt", "mini", "race", "sumo", "goal", "abilities", "puRotate", "puReroll", "sling", "tether", "jump", "timedRuns", "marks", "bumperKick", "spawnOpts", "spawnAll", "contraptions", "traps", "tracks", "holes", "conveyorSpeed", "objects", "id", "name", "author", "mode", "description", "tiles", "layers", "links", "portals", "oneWay", "oneWayWeight", "tileTeam", "portalRest", "portalRestAll", "tileRest", "puPick", "puPickAll", "buttonHold", "buttonHoldAll", "spawnZones", "scoreIn", "powerups", "editors", "wallMat", "bouncy", "pieceOpts", "shapes", "drawn", "holdWin", "puMystery", "collisions", "tagging", "game", "source", "wallStyle", "minimap", "chatBubbles", "created", "updated", "floor", "tags", "art", "signs", "classic"];
/// the tiles a layered map plays on any of its layers, the ground's included: floor, ice, mud, walls (plain, rubber,
/// cushion, sticky, slick), corners, empty space, the features (spawns, flags, boosts, bombs, buttons, gates, spikes, orbs, end zones,
/// speed tiles, portals), bumper posts, button walls, the stairs up and down, water (water.rs), and the conveyors and
/// sand (belts.rs: each layer's own), and the hazards (traps.rs: lasers, spike traps, saws, crushers, crumbling floor,
/// shock floors; spikes.rs: spike blocks and switches; each layer's own, trapslayers.rs), cannons (cannon.rs: each
/// layer's, on its floor) and the ball pit (pit.rs: on the ground only, `PIT_GROUND`)
/// (custom-layer-tiles: one-way walls, each layer's on the one-way body (oneway.rs); timed doors, each layer's boxes on
/// the two phases' bodies (doors.rs); swap pads, paired across layers (swappad.rs); portal exits; checkpoints, the egg's
/// tile, rally balls (a ground one a mars ball, mars.rs; a layer's a feature only) and the gravity pieces' tiles, plain
/// floor top-down; low walls; springs and fans, each on its floor (gpieces.rs); magnet walls, the ground's pulling ground
/// balls only, gpieces.rs)
/// (custom-layer-ramps: the ramps, each layer's lips on its lips body and each ball rolling and flying on its own floor's,
/// air.rs)
pub(crate) const LAYER_TILES: &str = concat!(".i# 7913=~&$rbRBomn@xgkUIJKhj*Y%[]()±pudDO}{!;»«¯¸?6482fyla§Gw¦¨¤¬÷z£¢¥¡¿©V°", "EWNSLHCMtT-PceQqs:|/,+_50", "><^vAFZX");
/// the tiles a side-view gravity map's layers play (custom-layer-gravity): walls and corners, sticky and slick walls,
/// spawns, flags, boosts, bombs, spikes, orbs, the stairs; the neutral flag and end zones, ice and mud, rubber and
/// cushion walls, speed tiles, gates and buttons, button walls, low walls; one-way walls; timed doors, swap pads,
/// portal exits; bumper posts and portals (each layer's, as on a top-down layered map); checkpoints, springs and fans
/// and loops (each on its layer), and the ground's gravity pieces: gravity zones, grind rails, kickers and magnet walls
/// (on a layer their tiles are nothing, a magnet tile a plain wall), the egg's tile and Rally's ball (features); water
/// and sand (gwet.rs, each layer's own, the ball's floor's) and cannons (each on its floor, cannon.rs)
/// (custom-layer-grav-pushes: black and white holes, each pulling the balls on its floor, and conveyors, each layer's
/// belts pushing the balls on it: belts.rs, as physics.ts pushes reads the ball's floor on any layered map)
/// (custom-layer-grav-hazards: the hazards, each layer's own as on a layered top-down map, trapslayers.rs, with a
/// gravity map's crumbling floor (a body per patch solid only on its floor, broken by a pound on that floor) and
/// platforms (carrying the balls on their own floor, gravmovers.rs): lasers, spike traps, saws, crushers, the crumbling
/// and shock floors, spike blocks and their switches)
/// (custom-layer-grav-pit: the ball pit, the ground's (PIT_GROUND), its balls stacked from each pit's floor up and swum
/// through by the ground's balls only, pit.rs gravity.rs)
/// (custom-layer-grav-ramps: the ramps, each layer's lips on its floor and no ground under the balls, as a gravity map
/// of one floor plays them: layers.rs build_layered's gramp)
pub(crate) const GRAV_LAYER_TILES: &str = concat!(".# 7913&$rbRBomn@*%Y[]", "}{!;»«¯¸", "iu=~()±xgkhjUIJKdD_", "EWNSLHCM", "tT-P", "Op", "c50:|/,+qseQ", "?§V", "Gw6482fyla", "÷¦¨¤¬z£¢¥¡¿©", "°", "><^vAFZX");
/// the modes a side-view gravity map with layers plays (custom-layer-gravity): capture the flag, neutral flag, Hangout,
/// Eggball, Frisbee and Rally
/// (custom-layer-grav-modes: Infection, Light trails, Knockout and Race too, floor-blind as on a layered top-down map, on
/// the gravity map's physics as on one floor)
pub const GRAV_LAYER_MODES: [&str; 10] = ["ctf", "nf", "hang", "egg", "disc", "rally", "infect", "trails", "knock", "race"];
/// the mini-games a side-view gravity map with layers plays (custom-layer-grav-minis): the gravity games of LAYER_MINIS
/// (custom-layer-grav-boss: and Boss fight on its side-view map, its bots from the brain with the gravity block and its
/// mode block, gravbrain.rs grav_block_mini)
pub const GRAV_LAYER_MINIS: [&str; 7] = ["hoops", "volley", "heavyweights", "ledgearrows", "bossfight", "sandvolley", "watervolley"];
/// a gravity map's own settings a layered one may set: its gravity, checkpoints for a team or each player and picking
/// one on respawn (cps.rs), Nimble or Box movement (boxy.rs)
/// (and wallJump: a gravity map switching wall jump off, walljump.rs; stomp: Stomp's default, stomp.rs; jumps: its jump
/// count, gravity.rs grav-jumps)
const GRAV_MAP_KEYS: [&str; 7] = ["gravity", "checkpoints", "checkpointPick", "gravityStyle", "wallJump", "stomp", "jumps"];
/// (custom-layer-grav-objects: a layered gravity map's free objects (obj_ok's, each on its layer), drawn walls and wall
/// pieces (the map's and each layer's) play there as on a top-down layered map, on the gravity map's physics; before it
/// only the hazards' objects and water pools did)
/// the stairs' tiles, up and down (map.ts TILE_EDGES 'stairs', 'stairs down')
pub const STAIR_TILES: &str = "!};{¯»¸«";
/// pit.ts: on a multi-layer map pits are on the ground (a layer's pit tile isn't played)
const PIT_GROUND: char = '°';
/// a free object a layered map may hold, on any of its layers: a kind freeobjs.rs plays (signs, one-way gates, fixed
/// blocks, magnet blocks, spikes, bumpers, boosts, orbs, portals, water pools) or an item pad of a kind items.rs plays
/// (a pad with no item being nothing), conveyor strips (strips.rs, on the ball's layer), black and white holes
/// (holes.rs, each pulling its own floor), elastic bands (belts.rs, each holding its own floor's balls), map balls
/// (spares.rs, each back at its own spot on its layer), the hazards' lasers, spike traps, saws, crushers, platforms and
/// moving floors (trapslayers.rs, each on its layer); and since custom-layer-items Hover and Tilt pads (items.rs
/// PLAYED_FLAT), tilt switches (tiltsw.rs, pressed on their layer) and free kickers (air.rs, a ramp on their layer);
/// never the rest
pub fn obj_ok(o: &Value) -> bool {
    o["kind"].as_str().map_or(false, |k| super::traps::TRAP_OBJ_KINDS.contains(&k)) || (o["kind"] == "block" && crate::objects::truthy(&o["params"]["mov"])) || o["kind"] == "anvil" || crate::freeobjs::played(o) || matches!(o["kind"].as_str(), Some("band") | Some("ball")) || (o["kind"].as_str() == Some("item") && o["params"]["it"].as_str().map_or(true, |it| super::items::PLAYED_FLAT.contains(&it))) || matches!(o["kind"].as_str(), Some("tilt") | Some("kicker") | Some("spring") | Some("fan") | Some("lowg") | Some("flip") | Some("rail") | Some("cannon"))
}
/// the powerups a layered map's games give (each one's floor rules ported)
pub const LAYER_PU: [&str; 22] = ["grip", "blast", "hunter", "freeze", "invis", "shrink", "grow", "light", "dash", "magnet", "repel", "bouncy", "brake", "oil", "mine", "blink", "swap", "grapple", "shock", "sitter", "slowmo", "heavy"];

/// a ball's floor and the room's notes of it (powers.rs Pw.fl)
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct BallFloor {
    /// BallPower.layer's floor: 0 the ground
    pub floor: u8,
    /// Player.floorWas: the floor the room last saw the ball on (kept through a pop)
    pub was: u8,
    /// the layer of the spot the ball comes back at next (pickSpawn's third number)
    pub spot: u8,
}

/// a stair as a way up from layer l to l + 1 (mapLayers.ts Stair: dx, dy the way up)
#[derive(Clone, Copy, Debug)]
pub struct Stair {
    pub x: i32,
    pub y: i32,
    pub dx: i32,
    pub dy: i32,
    pub l: u8,
}

/// one layer's own grid (wall pieces' cells as wall) and byCell
#[derive(Clone, Debug, Default)]
pub struct View {
    pub grid: Vec<Vec<char>>,
    pub by_cell: Vec<Vec<usize>>,
}

/// the room's layers (None on a map with one)
#[derive(Default)]
pub struct Layers {
    pub views: Vec<View>,
    /// which layers are planes (bit l)
    #[allow(dead_code)]
    pub planes: u32,
    pub stairs: Vec<Stair>,
    /// stairsBefore: each ball's place before the step (player index)
    pre: Vec<(usize, f64, f64)>,
    /// and each Dungeon foe's (foe index: dungeon.rs)
    pre_foes: Vec<(usize, f64, f64)>,
    /// the floor this Room.explode reaches (-1: every floor)
    blast: i32,
    /// (compare's line) ball-ticks off the ground, stairs taken up and down, portal trips to another floor
    pub counts: [u32; 4],
    /// each layer's deadly drawn walls (cad.rs DeadlyIndex: tileRules' deadlyTouch on the ball's own layer view)
    pub deadly: Vec<Option<crate::cad::DeadlyIndex>>,
}

/// the world's side of the layers (sim.rs `floors`): each layer shape's floors (bit l), each ball body's floor (the
/// room's, before each step), each floor's wall materials, and the floor a hook's ray is on
#[derive(Default)]
pub struct SimFloors {
    pub lm: HashMap<i32, u8>,
    pub ball: HashMap<i32, u8>,
    pub mats: Vec<Mats>,
    pub ray: u8,
    /// each floor's sticky walls (sticky.rs: stretch.ts stickyIndex of the layer's view)
    pub sticky: Vec<Option<crate::sticky::StickyIx>>,
    /// each prop's dynamic bodies' floor (ctFloorOf: contraptions.rs ctlayers.rs)
    pub props: HashMap<i32, u8>,
    /// the stairs' back edges' shapes (sub 'stair', material 0: the pre-solve's walls, a gravity map's landing rule)
    pub stairs: Vec<i32>,
}

impl SimFloors {
    /// the floor a body in a contact is on: a ball's own, any other moving body the ground's, a static one none
    fn floor(&self, s: &ShapeInfo, bodies: &crate::sim::HVec<SimBody>) -> Option<u8> {
        if s.kind == Kind::Ball {
            Some(self.ball.get(&s.body).copied().unwrap_or(0))
        } else if bodies[s.body as usize].dynamic {
            // (a prop's on its floor, any other moving body on the ground)
            Some(self.props.get(&s.body).copied().unwrap_or(0))
        } else {
            None
        }
    }
    /// physics.ts createWorld's pre-solve on a multi-layer map: two bodies on different floors pass, and a shape solid
    /// on some floors only lets the other through when it isn't on one of them
    pub fn parted(&self, sa: i32, fa: &ShapeInfo, sb: i32, fb: &ShapeInfo, bodies: &crate::sim::HVec<SimBody>) -> bool {
        let (ya, yb) = (self.floor(fa, bodies), self.floor(fb, bodies));
        if let (Some(a), Some(b)) = (ya, yb) {
            if a != b {
                return true;
            }
        }
        let solid = |s: i32, y: Option<u8>| match (self.lm.get(&s), y) {
            (Some(m), Some(y)) => (m >> y) & 1 != 0,
            _ => true,
        };
        !solid(sa, yb) || !solid(sb, ya)
    }
    /// the wall materials of the floor this body is on (physics.ts: the tile on the ball's own layer)
    pub fn mats_of(&self, body: i32) -> Option<&Mats> {
        self.mats.get(self.ball.get(&body).copied().unwrap_or(0) as usize)
    }
    /// the sticky walls of the floor this ball is on (applyInput's stickyIndex(layerView))
    pub fn sticky_of(&self, body: i32) -> Option<&crate::sticky::StickyIx> {
        self.sticky.get(self.ball.get(&body).copied().unwrap_or(0) as usize).and_then(|s| s.as_ref())
    }
    /// hookCast's lm check: a shape with floors of its own holds a hook only on them
    pub fn ray_passes(&self, s: i32) -> bool {
        self.lm.get(&s).map_or(false, |m| (m >> self.ray) & 1 == 0)
    }
}

/// a map with layers (parseMap: a non-empty `layers` list)
pub fn layered(def: &Value) -> bool {
    def["layers"].as_array().map_or(false, |a| !a.is_empty())
}
/// mapLayers.ts layerCount
pub fn layer_count(def: &Value) -> usize {
    1 + def["layers"].as_array().map_or(0, |a| a.len()).min(MAX_LAYERS - 1)
}
/// the map's width in UTF-16 units (Math.max of the rows' lengths)
fn width_of(def: &Value) -> usize {
    def["tiles"].as_array().map_or(0, |r| r.iter().map(|x| x.as_str().map_or(0, |s| s.encode_utf16().count())).max().unwrap_or(0))
}
/// map.ts fitLayerRows: a layer's rows at the ground's size, missing cells and rows wall, extra ones dropped
fn fit_rows(tiles: &Value, w: usize, h: usize) -> Vec<String> {
    let rows = tiles.as_array().cloned().unwrap_or_default();
    (0..h)
        .map(|y| {
            let r: String = rows.get(y).and_then(|v| v.as_str()).map(|s| s.chars().take(w).collect()).unwrap_or_default();
            let n = r.chars().count();
            if n < w { r + &"#".repeat(w - n) } else { r }
        })
        .collect()
}
/// map.ts layerDef: the map as layer l sees it (its tiles and per-tile settings, the map's rules), with no links,
/// portals or objects (joined across every layer afterwards) and, off the ground, no spawn areas
pub fn layer_def(def: &Value, l: usize) -> Value {
    let mut out = def.clone();
    let o = out.as_object_mut().unwrap();
    for k in ["layers", "links", "portals", "oneWay", "oneWayWeight", "objects"] {
        o.shift_remove(k);
    }
    if l == 0 {
        return out;
    }
    let h = def["tiles"].as_array().map_or(0, |a| a.len());
    let w = width_of(def);
    let lay = &def["layers"][l - 1];
    o.shift_remove("spawnZones");
    o.insert("tiles".into(), serde_json::json!(fit_rows(&lay["tiles"], w, h)));
    for k in LAYER_FIELDS {
        match lay.get(k) {
            Some(v) if !v.is_null() => {
                o.insert(k.into(), v.clone());
            }
            _ => {
                o.shift_remove(k);
            }
        }
    }
    out
}

/// a value that sets nothing (rotations.rs empty)
fn empty(v: &Value) -> bool {
    match v {
        Value::Null | Value::Bool(false) => true,
        Value::String(s) => s.is_empty(),
        Value::Array(a) => a.is_empty(),
        Value::Object(o) => o.is_empty(),
        Value::Number(n) => n.as_f64() == Some(0.0),
        _ => false,
    }
}
/// the modes with a ball of their own a layered map plays (custom-layer-balls-modes): Eggball's and Frisbee's egg and
/// Rally's big ball on the ground, where only ground balls catch the egg and the goal blast reaches (egg.rs, rally.rs)
pub const BALL_MODES: [&str; 3] = ["egg", "disc", "rally"];
/// the mini-games a layered map plays (custom-layer-minis): every top-down game whose user maps play (rotations.rs
/// mini_map_ok), but the arenas with a ceiling (Boostball, Skate rink), Dungeon and Boss fight (their own rows only), the
/// gravity games; each reads its own pieces by place, floor-blind as the Node room's
/// (shared/minis), its balls and props on the ground, its bots the brain's; since custom-layer-tilt Tilt maze too (its
/// goal the ground's end zones by place and its steps over the ground's walls from every floor's end zones, as
/// groupF.ts TiltMaze reads room.map: mini4.rs; the push floor-blind), and since custom-layer-curling Curling (its stones
/// on their floors, its bumper posts each solid and kicking on its own: rotations.rs lets them beside props there), and
/// since custom-layer-dungeon Dungeon (its own row's tiles and the stairs on every layer, rotations.rs; its foes on their
/// floors, dungeon.rs), and since custom-layer-bossfight Boss fight with its gravity off (the same foes' floors)
/// (custom-layer-grav-minis: the gravity games, Basketball, Volleyball, Heavyweights and Ledge arrows, on a side-view
/// map with layers (GRAV_LAYER_MINIS) or with their gravity taken off; each reads its own pieces by place, floor-blind as
/// the Node room's (minis/groupF.ts, groupL.ts, groupG.ts), its ball on the ground: volley.rs made in the layered build)
/// (custom-layer-shell: Boostball and Skate rink under their arena's ceiling, the big ball on the ground: boostball.rs)
pub const LAYER_MINIS: [&str; 36] = ["knockout", "spleef", "potato", "redlight", "keepaway", "freeze", "gold", "chairs", "paint", "memory", "hockey", "dodge", "wisp", "koth", "joust", "survival", "simon", "jugg", "gungame", "arrows", "deatharrows", "herd", "bowling", "cannons", "tilt", "curling", "dungeon", "bossfight", "hoops", "volley", "heavyweights", "ledgearrows", "boostball", "skate", "sandvolley", "watervolley"];
/// can tb-rooms play this map's layers as the Node room does? Capture the flag, neutral flag or Hangout (hang.rs, as on a
/// map of one floor: custom-layer-modes), Eggball, Frisbee or Rally (BALL_MODES), top-down, at most
/// MAX_LAYERS - 1 layers, each a floor or a plane whose tiles are LAYER_TILES and whose own settings are the ported
/// ones; the ground's tiles LAYER_TILES too, no map script (rotations.rs checks the ground's other fields)
pub fn playable(def: &Value) -> bool {
    let Some(ls) = def["layers"].as_array() else { return false };
    if ls.is_empty() || ls.len() > MAX_LAYERS - 1 || !(matches!(def["mode"].as_str(), Some("ctf") | Some("nf") | Some("hang") | Some("knock") | Some("infect") | Some("trails") | Some("race") | Some("mini")) || def["mode"].as_str().map_or(false, |m| BALL_MODES.contains(&m))) {
        return false;
    }
    // (a mini-game: one of LAYER_MINIS, custom-layer-minis)
    if def["mode"].as_str() == Some("mini") && !def["mini"].as_str().map_or(false, |g| LAYER_MINIS.contains(&g)) {
        return false;
    }
    // (a side-view gravity map's layers: only the tiles GRAV_LAYER_TILES, each played on its floor, in the modes
    // GRAV_LAYER_MODES, with the gravity map's own settings: custom-layer-gravity; Reach the goal there too since
    // custom-layer-grav-objects, goal.rs by place, any floor)
    let grav = super::gravity::map_gravity(def) > 0.0;
    let ok_tile = |c: char| LAYER_TILES.contains(c) && (!grav || GRAV_LAYER_TILES.contains(c));
    // (and a gravity game's mini-game: GRAV_LAYER_MINIS, custom-layer-grav-minis)
    let grav_mini = def["mode"].as_str() == Some("mini") && def["mini"].as_str().map_or(false, |g| GRAV_LAYER_MINIS.contains(&g));
    if grav && !(def["mode"].as_str().map_or(false, |m| GRAV_LAYER_MODES.contains(&m)) || grav_mini) {
        return false;
    }
    // (the floor's tilt top-down only: custom-layer-tilt)
    // (a map script it plays, scriptroom.rs script_ok: things looked up on their own layer, custom-layer-script)
    let key_ok = |k: &str, v: &Value| empty(v) || (k == "script" && super::scriptroom::script_ok(v)) || (MAP_KEYS.contains(&k) && !(grav && k == "tilt")) || (grav && GRAV_MAP_KEYS.contains(&k));
    if def.as_object().map_or(true, |o| o.iter().any(|(k, v)| !key_ok(k, v))) {
        return false;
    }
    // (drawn walls, old and CAD, on any layer: no movable shape, a prop, drawn.rs)
    if !crate::drawn::playable(def) {
        return false;
    }
    // (free objects on any layer: obj_ok's)
    if !def["objects"].as_array().map_or(true, |a| a.iter().all(obj_ok)) {
        return false;
    }
    let tiles_ok = |rows: &Value| rows.as_array().map_or(false, |r| r.iter().all(|x| x.as_str().map_or(false, |s| s.chars().all(ok_tile))));
    if !tiles_ok(&def["tiles"]) {
        return false;
    }
    let h = def["tiles"].as_array().map_or(0, |a| a.len());
    let w = width_of(def);
    ls.iter().all(|lay| {
        let Some(o) = lay.as_object() else { return false };
        // (a layer's own settings: the ported ones, drawn walls as drawn.rs plays them, the rest unset)
        let keys_ok = o.iter().all(|(k, v)| LAYER_KEYS.contains(&k.as_str()) || k == "drawn" || empty(v));
        let kind_ok = matches!(lay["kind"].as_str(), Some("floor") | Some("plane"));
        let rows: Vec<String> = fit_rows(&lay["tiles"], w, h);
        keys_ok && kind_ok && rows.iter().all(|r| r.chars().all(|c| ok_tile(c) && c != PIT_GROUND))
    })
}
/// a powerup a layered map's game can give (every powerup on a map with one layer)
pub fn pu_ok(def: &Value, k: &str) -> bool {
    // (and a gravity map's own powerups on its floors: Triple Jump, Wall Jump, Glide, Ground Pound (its landing on the
    // pounder's floor, gravity.rs), Jet Burst; custom-layer-gravity)
    !layered(def) || LAYER_PU.contains(&k) || (super::gravity::map_gravity(def) > 0.0 && super::rotations::GRAVITY_PU.contains(&k))
}

/// mapLayers.ts STAIR_DIR and STAIR_DOWN_DIR
fn stair_dir(c: char) -> Option<(i32, i32)> {
    match c {
        '}' => Some((1, 0)),
        '{' => Some((-1, 0)),
        '!' => Some((0, -1)),
        ';' => Some((0, 1)),
        _ => None,
    }
}
fn stair_down_dir(c: char) -> Option<(i32, i32)> {
    match c {
        '»' => Some((1, 0)),
        '«' => Some((-1, 0)),
        '¯' => Some((0, -1)),
        '¸' => Some((0, 1)),
        _ => None,
    }
}
/// mapLayers.ts stairsOf: every stair with a layer to lead to, as a way up from l to l + 1 (a stair down on layer n is
/// the stair up from n - 1 facing the other way)
fn stairs_of(grids: &[Vec<Vec<char>>]) -> Vec<Stair> {
    let mut out = vec![];
    for (l, g) in grids.iter().enumerate() {
        for (y, row) in g.iter().enumerate() {
            for (x, &c) in row.iter().enumerate() {
                if l + 1 < grids.len() {
                    if let Some((dx, dy)) = stair_dir(c) {
                        out.push(Stair { x: x as i32, y: y as i32, dx, dy, l: l as u8 });
                    }
                }
                if l > 0 {
                    if let Some((dx, dy)) = stair_down_dir(c) {
                        out.push(Stair { x: x as i32, y: y as i32, dx: -dx, dy: -dy, l: l as u8 - 1 });
                    }
                }
            }
        }
    }
    out
}
/// map.ts charAt: a tile, wall off the map
fn char_at(g: &[Vec<char>], x: i64, y: i64) -> char {
    if x < 0 || y < 0 || y as usize >= g.len() || x as usize >= g[y as usize].len() {
        return '#';
    }
    g[y as usize][x as usize]
}
/// mapLayers.ts fitsOn: does a ball of radius r fit at (x, y) on this layer (walls, corners whole, one-way walls, bumper
/// posts, shut-first button walls and doors shut at `tick` in the way)
fn fits_on(g: &[Vec<char>], x: f64, y: f64, r: f64, tick: u32) -> bool {
    for cy in (y - r).floor() as i64..=(y + r).floor() as i64 {
        for cx in (x - r).floor() as i64..=(x + r).floor() as i64 {
            let nx = (cx as f64).max(x.min(cx as f64 + 1.0));
            let ny = (cy as f64).max(y.min(cy as f64 + 1.0));
            if (x - nx) * (x - nx) + (y - ny) * (y - ny) >= r * r {
                continue;
            }
            let c = char_at(g, cx, cy);
            if crate::mapgrid::is_solid(c) || matches!(c, '7' | '9' | '1' | '3' | 'E' | 'W' | 'N' | 'S' | 'L' | 'H' | 'C' | 'M' | 'O' | 'd') {
                return false;
            }
            // (a timed door shut at the step's tick: doors.rs)
            if Room::door_shut_at(c, tick) {
                return false;
            }
        }
    }
    true
}

/// map.ts parseMap's feature loop for one layer's tiles (Room::build's, with the layer's own settings and its tag)
fn tile_feats(def: &Value, grid: &[Vec<char>], layer: usize, features: &mut Vec<Value>) {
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
                '*' => ("spike", 0),
                'Y' => ("flag", 0),
                '%' => ("powerup", 0),
                '[' => ("endzone", 1),
                ']' => ("endzone", 2),
                '(' => ("speed", 1),
                ')' => ("speed", 2),
                '±' => ("speed", 0),
                'O' => ("bumper", 0),
                'd' | 'D' => ("bwall", 0),
                // (black and white holes, the layer's own MapDef.holes: holes.rs)
                'G' => ("spike", 0),
                'w' => ("whitehole", 0),
                // (the hazards' tile features, the layer's own: trapslayers.rs)
                '¦' => ("laser", 0),
                '¨' => ("trap", 0),
                // (a team portal: MapDef.tileTeam on its cell takes only that team's balls)
                'p' => ("portal", { let t = def["tileTeam"][format!("{x},{y}")].as_u64().unwrap_or(0); if (1..=4).contains(&t) { t } else { 0 } }),
                // (custom-layer-tiles: a checkpoint, a portal exit, a timed door, a rally ball, the egg's tile, a swap pad)
                'c' => ("checkpoint", 0),
                'P' => ("exit", 0),
                't' | 'T' => ("door", 0),
                'Q' => ("rally", 0),
                'e' => ("egg", 0),
                '-' => ("swappad", 0),
                _ => continue,
            };
            // (a team tile made green's or gold's by MapDef.tileTeam; not flags or gates)
            let team = if team != 0 && ty != "flag" && ty != "gate" {
                match def["tileTeam"][format!("{x},{y}")].as_u64() { Some(t @ 1..=4) => t, _ => team }
            } else { team };
            let mut f = serde_json::json!({ "i": features.len(), "type": ty, "x": x, "y": y, "cx": x as f64 + 0.5, "cy": y as f64 + 0.5, "team": team });
            if ty == "powerup" {
                let own = &def["puPick"][format!("{x},{y}")];
                let list = if own.as_array().map_or(false, |a| !a.is_empty()) { own.clone() } else { def["puPickAll"].clone() };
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
                // (a rotating orb's turn, the layer's own MapDef.puRotate: purules.rs)
                if let Some(r) = def["puRotate"][format!("{x},{y}")].as_f64().filter(|r| r.is_finite() && *r >= 5.0) {
                    f["rot"] = serde_json::json!(js_round(r.min(30.0) * 60.0) as i64);
                }
            }
            if ty == "spawn" {
                let o = &def["spawnOpts"][format!("{x},{y}")];
                let r = o["r"].as_f64().or_else(|| if o["r"].is_null() { def["spawnAll"]["r"].as_f64() } else { None });
                if let Some(r) = r.filter(|r| r.is_finite()) {
                    f["spread"] = serde_json::json!(r.min(30.0).max(0.0));
                }
                // (and its weight, 0 to 100: room.rs spawn_w)
                let wt = o["w"].as_f64().or_else(|| if o["w"].is_null() { def["spawnAll"]["w"].as_f64() } else { None });
                if let Some(wt) = wt.filter(|w| w.is_finite()) {
                    f["weight"] = serde_json::json!(wt.min(100.0).max(0.0));
                }
            }
            if ty == "boost" || ty == "bomb" || ty == "powerup" {
                if let Some(r) = def["tileRest"][format!("{x},{y}")].as_f64().filter(|r| r.is_finite()) {
                    f["rest"] = serde_json::json!(if r < 0.0 { -1 } else { js_round(r.min(600.0) * 60.0) as i64 });
                }
            }
            match c {
                'x' => {
                    f["targets"] = serde_json::json!([]);
                    let hs = &def["buttonHold"][format!("{x},{y}")];
                    let hs = if hs.is_null() { &def["buttonHoldAll"] } else { hs };
                    if let Some(v) = hs.as_f64().filter(|v| v.is_finite() && *v != 0.0) {
                        f["hold"] = serde_json::json!(if v < 0.0 { -1 } else { js_round(v.min(600.0) * 60.0) as i64 });
                    }
                }
                'g' | 'U' | 'I' | 'J' | 'K' => f["gateDefault"] = serde_json::json!("off"),
                'k' => f["gateDefault"] = serde_json::json!("all"),
                'h' => f["gateDefault"] = serde_json::json!("red"),
                'j' => f["gateDefault"] = serde_json::json!("blue"),
                'd' => f["shutFirst"] = serde_json::json!(true),
                'D' => f["shutFirst"] = serde_json::json!(false),
                'G' | 'w' => super::holes::tile_fields(def, x, y, c == 'w', &mut f),
                _ => {}
            }
            if ty == "portal" {
                let pr = &def["portalRest"][format!("{x},{y}")];
                let pr = if pr.is_null() { &def["portalRestAll"] } else { pr };
                if let Some(v) = pr.as_f64().filter(|v| *v >= 0.0) {
                    f["rest"] = serde_json::json!(js_round(v.min(600.0) * 60.0) as i64);
                }
            }
            if ty == "gate" {
                f["gatePressed"] = serde_json::json!("team");
                if let Some(d) = match c { 'U' => Some("7"), 'I' => Some("9"), 'J' => Some("1"), 'K' => Some("3"), _ => None } {
                    f["diag"] = serde_json::json!(d);
                }
            }
            if layer > 0 {
                f["layer"] = serde_json::json!(layer);
            }
            features.push(f);
        }
    }
}
/// a cell's layer ([x, y] the ground's, [x, y, l] layer l: a third number that isn't a layer finds nothing)
fn cell_layer(c: &Value) -> Option<usize> {
    match c.get(2) {
        None | Some(Value::Null) => Some(0),
        Some(v) => v.as_f64().filter(|l| l.fract() == 0.0 && *l >= 0.0).map(|l| l as usize),
    }
}
/// parseLayered's `at`: the first feature of a type on a cell of a layer
fn at(features: &[Value], n: usize, w: i64, h: i64, c: &Value, ty: &str) -> Option<usize> {
    let l = cell_layer(c).filter(|&l| l < n)?;
    let (x, y) = (c[0].as_i64()?, c[1].as_i64()?);
    if x < 0 || y < 0 || x >= w || y >= h {
        return None;
    }
    features.iter().position(|f| f["x"].as_i64() == Some(x) && f["y"].as_i64() == Some(y) && f["type"].as_str() == Some(ty) && f["layer"].as_u64().unwrap_or(0) as usize == l)
}
/// a cell's key in oneWayWeight (map.ts cellKey: ":layer" off the ground)
fn ckey(c: &Value) -> String {
    let l = c[2].as_i64().unwrap_or(0);
    if l != 0 { format!("{},{}:{}", c[0], c[1], l) } else { format!("{},{}", c[0], c[1]) }
}
/// map.ts resolveLinks across layers: each button's targets (gates, bombs, button walls), portal pairs both ways, then
/// one-way trips grouped by portal (one: a plain trip; several: exits by weight, the likeliest standing for it)
fn resolve_links(map: &Value, features: &mut [Value], n: usize, w: i64, h: i64) {
    for l in map["links"].as_array().cloned().unwrap_or_default() {
        let Some(b) = at(features, n, w, h, &l["button"], "button") else { continue };
        for t in l["targets"].as_array().cloned().unwrap_or_default() {
            if let Some(g) = at(features, n, w, h, &t, "gate").or_else(|| at(features, n, w, h, &t, "bomb")).or_else(|| at(features, n, w, h, &t, "bwall")).or_else(|| at(features, n, w, h, &t, "laser")).or_else(|| at(features, n, w, h, &t, "trap")) {
                let list = features[b]["targets"].as_array_mut().unwrap();
                if !list.iter().any(|v| v.as_u64() == Some(g as u64)) {
                    list.push(serde_json::json!(g));
                }
            }
        }
    }
    let send = |features: &mut [Value], from: usize, to: &Value| {
        let dest = at(features, n, w, h, to, "portal");
        features[from]["to"] = serde_json::json!([to[0].as_i64().unwrap_or(0), to[1].as_i64().unwrap_or(0)]);
        let tl = to[2].as_u64().unwrap_or(0);
        let o = features[from].as_object_mut().unwrap();
        if tl != 0 {
            o.insert("toLayer".into(), serde_json::json!(tl));
        } else {
            o.shift_remove("toLayer");
        }
        features[from]["pair"] = match dest { Some(d) => serde_json::json!(d), None => Value::Null };
    };
    for pr in map["portals"].as_array().cloned().unwrap_or_default() {
        let (a, b) = (&pr[0], &pr[1]);
        if let (Some(pa), Some(pb)) = (at(features, n, w, h, a, "portal"), at(features, n, w, h, b, "portal")) {
            if pa != pb {
                send(features, pa, b);
                send(features, pb, a);
            }
        }
        // (swap pads pair the same way, each knowing the other, across layers too: swappad.rs)
        if let (Some(sa), Some(sb)) = (at(features, n, w, h, a, "swappad"), at(features, n, w, h, b, "swappad")) {
            if sa != sb {
                features[sa]["pair"] = serde_json::json!(sb);
                features[sb]["pair"] = serde_json::json!(sa);
            }
        }
    }
    let mut trips: Vec<(usize, Vec<(Value, f64)>)> = vec![];
    for ow in map["oneWay"].as_array().cloned().unwrap_or_default() {
        let (a, b) = (&ow[0], &ow[1]);
        let Some(pa) = at(features, n, w, h, a, "portal") else { continue };
        let (bx, by) = (b[0].as_i64().unwrap_or(-1), b[1].as_i64().unwrap_or(-1));
        let inside = bx >= 0 && by >= 0 && bx < w && by < h;
        let same = a[0] == b[0] && a[1] == b[1] && a[2].as_i64().unwrap_or(0) == b[2].as_i64().unwrap_or(0);
        if !inside || same {
            continue;
        }
        let k = match trips.iter().position(|t| t.0 == pa) { Some(k) => k, None => { trips.push((pa, vec![])); trips.len() - 1 } };
        if trips[k].1.iter().any(|t| t.0[0] == b[0] && t.0[1] == b[1] && t.0[2].as_i64().unwrap_or(0) == b[2].as_i64().unwrap_or(0)) {
            continue;
        }
        let wt = map["oneWayWeight"][format!("{}>{}", ckey(a), ckey(b))].as_f64().filter(|w| *w > 0.0 && w.is_finite()).unwrap_or(1.0);
        // (mapCell: the third number only off the ground)
        let bl = b[2].as_i64().unwrap_or(0);
        let to = if bl != 0 { serde_json::json!([bx, by, bl]) } else { serde_json::json!([bx, by]) };
        trips[k].1.push((to, wt));
    }
    for (pa, list) in trips {
        if list.len() == 1 {
            send(features, pa, &list[0].0);
            continue;
        }
        let exits: Vec<Value> = list
            .iter()
            .map(|(to, wt)| {
                let d = at(features, n, w, h, to, "portal");
                let mut e = serde_json::json!({ "to": [to[0], to[1]], "w": wt, "pair": d });
                if let Some(l) = to[2].as_u64().filter(|l| *l != 0) {
                    e["toLayer"] = serde_json::json!(l);
                }
                e
            })
            .collect();
        features[pa]["exits"] = serde_json::json!(exits);
        let mut best = &list[0];
        for t in &list {
            if t.1 > best.1 {
                best = t;
            }
        }
        let to = best.0.clone();
        send(features, pa, &to);
    }
}
/// map.ts parseMap's spawn areas (the ground's, after its tiles): a spawn on the area's tile with its own spread
fn spawn_zones(map: &Value, w: usize, h: usize, features: &mut Vec<Value>) {
    let Some(zs) = map["spawnZones"].as_array() else { return };
    for z in zs {
        let team = z["team"].as_u64().unwrap_or(0);
        let (zx, zy) = (z["x"].as_f64().unwrap_or(f64::NAN), z["y"].as_f64().unwrap_or(f64::NAN));
        if (team == 1 || team == 2) && zx >= 0.0 && zy >= 0.0 && zx < w as f64 && zy < h as f64 {
            let (x, y) = (zx as i32, zy as i32);
            let spread = z["r"].as_f64().filter(|r| !r.is_nan()).unwrap_or(0.0).min(20.0).max(0.0);
            features.push(serde_json::json!({ "i": features.len(), "type": "spawn", "x": x, "y": y, "cx": x as f64 + 0.5, "cy": y as f64 + 0.5, "team": team, "spread": spread }));
        }
    }
}
/// map.ts matOf for a layer: a material's own tile, else MapDef.wallMat on a plain wall or a corner
fn mats_of(def: &Value, grid: &[Vec<char>]) -> Vec<u8> {
    let mut out = vec![];
    for (y, r) in grid.iter().enumerate() {
        for (x, &c) in r.iter().enumerate() {
            out.push(match c {
                '=' => 1,
                '~' => 2,
                '&' => 3,
                '$' => 4,
                '#' | '7' | '9' | '1' | '3' => match def["wallMat"][format!("{x},{y}")].as_str() {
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
            });
        }
    }
    out
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// createWorld and loadMap for a multi-layer map: the world layer by layer, the stairs' walls, the features of
    /// every layer joined, a room with no one in it yet (Room::build's for a map with one layer)
    pub(crate) fn build_layered(map: &Value, base: &Value) -> Room {
        let n = layer_count(map);
        let ph = &base["phys"];
        let w = unsafe {
            crate::tb2::tb_set_length_units(2.5);
            let o = &base["opt"];
            // (a side-view gravity map: the world pulls down at the map's gravity, gravity.rs; custom-layer-gravity)
            let w = crate::tb2::tb_world_create(0.0, gravity::map_gravity(map) as f32, num(o, "hertz") as f32, num(o, "dampingRatio") as f32, num(o, "pushMax") as f32, num(o, "restitutionThreshold") as f32, num(o, "maxSpeed") as f32, 1, if o["continuous"].as_bool() == Some(true) { 1 } else { 0 });
            // (room-563: a full world table gave -1, out of bounds in tb2.c; a panic closes this room instead)
            assert!(w >= 0, "tb2.c's world table is full");
            crate::tb2::tb_world_set_flags(w, 7);
            crate::tb2::tb_world_set_rigid_damping(w, num(o, "wallDampingRatio") as f32);
            w
        };
        let (fr, rest) = (num(ph, "wallFriction"), num(ph, "wallRestitution"));
        let mut shapes: Vec<Value> = vec![];
        let mut own_mats: Vec<(i32, u8)> = vec![];
        let mut oneway: Vec<(i32, (f64, f64, f64))> = vec![];
        let mut lm: HashMap<i32, u8> = HashMap::new();
        let mut defs = vec![];
        let mut grids: Vec<Vec<Vec<char>>> = vec![];
        let mut shaped_all = vec![];
        let mut loops_all = vec![];
        let mut bumpers: Option<crate::bumpers::Bumpers> = None;
        let mut bwalls = vec![];
        // (the timed doors of every layer: a body per phase, made at its first door on any layer, doors.rs)
        let mut doors = super::doors::Doors::default();
        // (the free objects, each on its own layer: objects.rs's index, freeobjs.rs)
        let fo_ix = crate::freeobjs::index(map);
        // (each layer's view first: its own settings and its grid, wall pieces' cells as wall, map.ts parseLayered)
        let mut views_in: Vec<(Value, Vec<Vec<char>>, Option<crate::wallpieces::Shaped>)> = (0..n).map(|l| {
            let def = layer_def(map, l);
            let mut grid: Vec<Vec<char>> = def["tiles"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().chars().collect()).collect();
            let shaped = crate::wallpieces::shape_grid(&def, &mut grid);
            (def, grid, shaped)
        }).collect();
        // (the ground: every layer's ramps, each ball on its own floor's, physics.ts createWorld's ex.ground with
        // hasRamps over the views; none without a ramp tile on any layer: air.rs)
        let mut ground = {
            let gs: Vec<Vec<Vec<char>>> = views_in.iter().map(|v| v.1.clone()).collect();
            air::Ground::of_layers(&gs, base)
        };
        // (free kickers: one-tile ramps, each on its own layer, the ramps' ground even with no ramp tile, ramps.ts hasRamps
        // with objIndexOf's kickers: air.rs; custom-layer-items)
        // (an arena with a ceiling, MapDef.shell: every ball's height, its tile walls touching nothing, shell.rs; on a map
        // with layers as on one floor, physics.ts createWorld binds it for any map: custom-layer-shell)
        let arena = shell::shell_of(map);
        let kicks = air::kickers_of(map);
        // (none in an arena with a ceiling, createWorld's !shell && hasRamps, as Room::build's)
        if !kicks.is_empty() && arena.is_none() && ground.is_none() {
            ground = Some(air::Ground::kickers(&views_in[0].1, base));
        }
        // (a flat map with Jump on, or with a Hover pad, or an arena with a ceiling: the air without ramps, every floor's,
        // jump.rs, items.rs, shell.rs; a layered map has no terrain on either room, terrain.ts terrainOf)
        if ground.is_none() && (jump::jump_map(map, base) || items::hover_map(map) || arena.is_some()) {
            ground = Some(air::Ground::flat(&views_in[0].1, base));
        }
        if let Some(g) = ground.as_mut() {
            g.kick = kicks;
            g.shell = arena.is_some();
            // (airTagsOn: off in Boostball, as Room::build's)
            if super::boostball::bb_map(map) {
                g.tags = false;
            }
        }
        for l in 0..n {
            let (def, grid, shaped) = std::mem::take(&mut views_in[l]);
            let (gw, gh) = (grid[0].len() as i32, grid.len() as i32);
            let from = shapes.len();
            // the walls body, its chains as capsules (traced round wall pieces on a layer with them)
            let loops: Vec<Vec<(f64, f64)>> = match &shaped {
                Some(s) => crate::wallpieces::trace_shaped(&grid, s),
                None => crate::mapgrid::trace_walls(&grid, gw, gh).into_iter().map(|lp| lp.into_iter().map(|p| (p.0 as f64, p.1 as f64)).collect()).collect(),
            };
            let (calls, edges) = crate::world::wall_calls_f(w as f64, 0.0, &loops, fr, rest);
            let mut wall_body = -1;
            let mut k = 0;
            // (each loop a fixture of its own on the layer's walls body, then each drawn ring: `fx` numbers them for an
            // arena's walls_off, as Room::build's)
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
            // (this layer's drawn walls: a chain each on its walls body after the loops, then one per hole, each hit its
            // own material, as Room::build's: drawn.rs)
            for d in shaped.as_ref().map_or(&[][..], |s| s.drawn.as_slice()).iter().filter(|d| crate::drawn::solid(d)) {
                let mut rings: Vec<(&[(f64, f64)], bool, bool)> = vec![(&d.pts, d.closed, true)];
                for hole in d.holes.as_deref().unwrap_or(&[]) {
                    rings.push((hole, true, false));
                }
                for (pts, closed, own) in rings {
                    let (dc, de) = crate::world::chain_calls(wall_body as f64, pts, closed, fr, rest);
                    fx += 1;
                    let mut edge_i: Vec<usize> = vec![];
                    let ne = if closed { pts.len() } else { pts.len().saturating_sub(1) };
                    for i in 0..ne {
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
            // the lips' body with this layer's ramp lips (air.rs) then its low walls, the one-way walls' body with this
            // layer's one-way tiles and drawn lines (buildBodies: a diagonal tile's edge as the grid is read, the drawn
            // lines', then the straight runs': oneway.rs, drawn.rs, sim.rs oneway)
            let lip_body = unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) };
            if let Some(g) = ground.as_mut() {
                g.build_lips_l(l, lip_body, fr, rest, &mut shapes);
            }
            bwalls::low_walls(lip_body, &grid, fr, rest, &mut shapes);
            let oneway_body = unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) };
            let (ow_diag, ow_runs) = super::oneway::tile_edges(&grid);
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
            // this layer's bumper posts, button walls and timed doors, in its feature order
            let (mut b, bw) = bwalls::posts_with(w, &grid, ph, fr, rest, &mut shapes, Some(&mut doors));
            // (each tile post's own kick, the layer's MapDef.bumperKick: bumpers.rs)
            b.tile_kicks(&def, &grid);
            match bumpers.as_mut() {
                Some(all) => {
                    all.ks.resize(all.posts.len(), 1.0);
                    all.posts.extend(b.posts);
                    all.ks.extend(b.ks);
                    all.cores.extend(b.cores);
                }
                None => bumpers = Some(b),
            }
            bwalls.extend(bw);
            // (then this layer's free bumpers, each with its own kick: its features come after every tile's, freeobjs.rs)
            crate::freeobjs::bumpers_on(w, fo_ix.as_ref(), base, l as i64, bumpers.as_mut().unwrap(), &mut shapes);
            // (tagFloor: every shape of this layer solid only for balls on its floor)
            for s in &shapes[from..] {
                lm.insert(s["h"].as_i64().unwrap() as i32, 1 << l);
            }
            defs.push(def);
            grids.push(grid);
            shaped_all.push(shaped);
            loops_all.push(loops);
        }
        // (an arena with a ceiling: no ramps under the balls, every layer's lips staying, as Room::build's drop_ramps)
        if arena.is_some() {
            if let Some(g) = ground.as_mut() {
                g.drop_ramps();
            }
        }
        let planes: u32 = (1..n).filter(|&l| map["layers"][l - 1]["kind"].as_str() == Some("plane")).fold(0, |a, l| a | (1 << l));
        // the stairs, and their back edges on one body: an edge each on its low floor (none to or from a plane)
        let stairs = stairs_of(&grids);
        let walls: Vec<&Stair> = stairs.iter().filter(|s| (planes >> s.l) & 1 == 0 && (planes >> (s.l + 1)) & 1 == 0).collect();
        let mut stair_walls = vec![];
        if !walls.is_empty() {
            let body = unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) };
            for s in walls {
                let (ex, ey) = (-s.dy as f64, s.dx as f64);
                let (bx, by) = (s.x as f64 + 0.5 + s.dx as f64 * 0.5, s.y as f64 + 0.5 + s.dy as f64 * 0.5);
                let (ax, ay, qx, qy) = (bx - ex * 0.5, by - ey * 0.5, bx + ex * 0.5, by + ey * 0.5);
                let h = unsafe {
                    // (filterMaskBits 0xffff less CAT_PROP: props pass)
                    crate::tb2::tb_def(0.0, fr as f32, rest as f32, 1, 0xffff & !0x40, 0, 0);
                    crate::tb2::tb_shape_capsule(body, ax as f32, ay as f32, qx as f32, qy as f32, crate::world::SKIN as f32)
                };
                // (no shape: Box2D refuses an edge shorter than its slop, tb2.c finishShape; skipped as the facade's buildShapes does)
                if h < 0 {
                    continue;
                }
                // (an Edge's own two points, for the corner fix's sweep; no ghost vertices, as a lone edge has none)
                shapes.push(serde_json::json!({ "h": h, "body": body, "type": "static", "bullet": false, "kind": "wall", "sub": "stair", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": false, "round": false, "shape": "edge", "radius": null, "edge": [ax, ay, qx, qy, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0] }));
                lm.insert(h, 1 << s.l);
                // (its shape for the pre-solve's walls (SimFloors.stairs), and its fixture's own material, 0: plain whatever
                // tile is behind it, physics.ts fixtureMat; custom-layer-gravity)
                stair_walls.push(h);
                own_mats.push((h, 0));
            }
        }
        // (setDoors(ex, 0) once every layer is built: an open phase's body off)
        doors.start();
        // (an arena with a ceiling: every wall built so far touches nothing, after setDoors, in createWorld's walk: every
        // layer's walls, lips' low walls, one-way lines, posts and the stairs' walls, bodies newest first: shell.rs)
        if arena.is_some() {
            shell::walls_off(&shapes);
        }
        // (buildPieces on the whole map: every layer's springs and fans, a gravity map's loops each on its layer, and the
        // ground's gravity pieces; the loops' arcs, then the ground's grind rails and kickers, a body each, before the
        // objects' bodies: gpieces.rs; each loop arc solid only on its own floor (its lm), the rails and kickers only on
        // the ground's (tagFloor(world, 0) at the end): custom-layer-gravity)
        let pieces = gpieces::create_layers(map, &defs, &grids);
        let mut loop_lm = vec![];
        let (rail_shapes, kick_shapes) = if gravity::map_gravity(map) > 0.0 {
            let from = shapes.len();
            let rk = gpieces::bodies(w, pieces.as_ref(), &mut shapes, &mut loop_lm);
            for s in &shapes[from..] {
                // (a loop's arc and a free kicker's curve on their own floor, buildObjKickers' lm; the rest the ground's)
                let l = if s["sub"] == "loop" || s["sub"] == "kicker" { s["fl"].as_u64().unwrap_or(0) } else { 0 };
                lm.insert(s["h"].as_i64().unwrap() as i32, 1 << l);
            }
            rk
        } else {
            (vec![], vec![])
        };
        // the free one-way gates, magnet blocks and fixed wall blocks, each solid on its own layer (buildObjBodies, after
        // the stairs' walls)
        // (the magnet blocks' shapes kept: on a gravity map each grips like a slick sticky wall, gravity.rs; a ground of
        // its own left them out, custom-layer-grav-objects)
        let mut obj_mags = vec![];
        for (h, l) in crate::freeobjs::obj_bodies(w, fo_ix.as_ref(), base, &mut shapes, &mut oneway, &mut own_mats, &mut obj_mags) {
            lm.insert(h, 1 << l);
        }
        // the belts and sand of every layer, the conveyor strips and the one-sided bands' frames (buildBodies' conveyor
        // cells on each layer's view, physics.ts convL; buildObjBodies' band frames), after the objects' bodies, as
        // Room::build's: belts.rs
        let belts = crate::room::belts::create_layers(w, map, &defs, &grids, ph, &mut shapes);
        // (a one-sided band's frame solid only on its band's floor: buildObjBodies' lm(r.l))
        for &(h, l) in belts.as_ref().map_or(&[][..], |b| b.0.frame_l.as_slice()) {
            lm.insert(h, 1 << l);
        }
        // the hazards' crushers and platforms, a kinematic body each solid only on its floor (buildTrapWorld's lm(m.l),
        // after buildObjBodies: trapslayers.rs)
        super::traps::layered::mover_bodies(w, map, ph, num(base, "planckSlop"), &mut shapes, &mut lm);
        // (a gravity map: every layer's crumbling patches, a static body each solid only on its floor, in the features'
        // order: buildTrapWorld's lm(C.l); custom-layer-grav-hazards)
        let (mut crumble_bodies, mut crumble_shapes) = (vec![], vec![]);
        if gravity::map_gravity(map) > 0.0 {
            for l in 0..grids.len() {
                let from = crumble_shapes.len();
                super::traps::crumble_bodies_on(w, &defs[l], &grids[l], ph, &mut shapes, &mut crumble_bodies, &mut crumble_shapes);
                for &sh in &crumble_shapes[from..] {
                    lm.insert(sh, 1 << l);
                }
            }
        }
        // the props, each on its floor (buildContraptions after the hazards' world: contraptions.rs ctlayers.rs)
        let mut ct = super::contraptions::build(w, map, base, &grids[0], &mut shapes, &mut own_mats);
        if let Some(cw) = ct.as_ref() {
            super::contraptions::ctlayers::floor_masks(cw, &shapes, &mut lm);
        }
        // the ball pit on the ground, its rim and balls synced as the props' dots (buildPit after the contraptions; its
        // rim the ground's, tagFloor 0: pit.rs)
        let from = shapes.len();
        let mut pit = super::pit::build_l(w, map, &grids[0], &mut shapes, true);
        if let Some(pw) = pit.as_mut() {
            for s in &shapes[from..] {
                if s["type"] != "dynamic" {
                    lm.insert(s["h"].as_i64().unwrap() as i32, 1);
                }
            }
            let cw = ct.get_or_insert_with(|| super::contraptions::CtWorld::with_ground(unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) }));
            match cw.sync_dots(pw.balls.len()) {
                Some(first) => pw.first_slot = first,
                None => panic!("a ball pit past the props block's slots isn't ported"),
            }
        }
        // (Rally's big ball on the first rally ball tile of any layer, its body on the ground, before the mars balls:
        // rally.rs create_on; custom-layer-balls-modes)
        let puck = if base["predBig"].as_bool() == Some(false) { None } else { super::rally::create_on(w, map, &grids[0], &grids[1..], ph, &mut shapes) };
        // (the mars balls: each rally ball tile on the ground in map order, up to MARS_MAX, at its start spot on the ground's
        // view, after the world (loadMap: the features' rally balls of layer 0); a layer's rally ball is a feature only:
        // mars.rs)
        // (a page's predictor makes its mars balls as the page does, when it hears of them, as Room::build: predict_state.rs;
        // made here they sat in Room.mars with no id in the predictor's list: incident rs-pred-mars-floors)
        let mars = if base["predMars"].as_bool() == Some(false) { vec![] } else { crate::mars::create_all(w, map, &grids[0], ph, &mut shapes) };
        // (Eggball's and Frisbee's egg on the first egg tile of any layer, its body and the ground's spike posts on the
        // ground, after the mars balls: egg.rs create_on; Frisbee's stall time as Room::build's)
        let stall = if base["isPrivate"].as_bool().unwrap_or(true) { base["settings"]["rules"]["discStall"].as_f64() } else { None };
        // (and the posts on the ground's free spikes after its tiles', as Room::build's: addEggPosts skips a layer's)
        let obj_spikes: Vec<(f64, f64)> = fo_ix.as_ref().map_or(vec![], |ix| ix.features().into_iter().filter(|(oi, ty, _, e)| *ty == "spike" && e.get("hole").is_none() && ix.list[*oi].l == 0).map(|(oi, ..)| (ix.list[oi].x, ix.list[oi].y)).collect());
        let egg = if base["predEgg"].as_bool() == Some(false) { None } else { super::egg::create_on(w, map, &grids[0], &grids[1..], &obj_spikes, &mut shapes, js_round(stall.unwrap_or(3.0) * 60.0) as i64) };
        // (Hockey's puck, the mode's constructor after loadMap's balls: hockey.rs; on the ground, custom-layer-minis)
        let hockey_puck = if base["predBig"].as_bool() == Some(false) { None } else { hockey::create(w, map, grids[0][0].len(), grids[0].len(), ph, &mut shapes) };
        // (Volleyball's ball, the mode's constructor too, on the ground over the ground's middle: volley.rs; it was never
        // made here, so the net stood at 0 and every red ball was sent back at once: custom-layer-grav-minis)
        let volley_ball = super::volley::create(w, map, &grids[0], &mut shapes);
        // (Boostball's big ball, the mode's constructor too, on the ground at the map's ball spot: boostball.rs;
        // custom-layer-shell)
        // (a predictor's room makes none: the page makes its own, as Rally's; boostball.rs "the page's predictor")
        let bb_puck = if base["predBig"].as_bool() == Some(false) { None } else { super::boostball::create(w, map, grids[0][0].len(), grids[0].len(), ph, &mut shapes) };
        // the features: the ground's tiles and spawn areas, then each layer's tiles, then the links and portals
        let (gw, gh) = (grids[0][0].len(), grids[0].len());
        let mut features = vec![];
        for l in 0..n {
            tile_feats(&defs[l], &grids[l], l, &mut features);
            // (the layer's crumbling floor patches after its tiles, each with its own settings: map.ts crumbleFeatures)
            for cells in super::traps::patches(&defs[l], &grids[l]) {
                let (x, y) = (cells[0] % gw as i64, cells[0] / gw as i64);
                let mut f = serde_json::json!({ "i": features.len(), "type": "crumble", "x": x, "y": y, "cx": x as f64 + 0.5, "cy": y as f64 + 0.5, "team": 0, "cells": cells });
                if l > 0 {
                    f["layer"] = serde_json::json!(l);
                }
                features.push(f);
            }
            if l == 0 {
                spawn_zones(map, gw, gh, &mut features);
            }
        }
        resolve_links(map, &mut features, n, gw as i64, gh as i64);
        // (the free objects' features after every layer's tiles and the links, each on its own layer: map.ts addObjects)
        crate::freeobjs::add_features(fo_ix.as_ref(), &mut features, gw as i64, gh as i64);
        // (the hazards' own features last, every layer's: map.ts buildTraps, trapslayers.rs)
        super::traps::layered::add_features(map, &mut features);
        let js = serde_json::json!({ "shapes": shapes, "players": [], "features": features, "map": map, "phys": base["phys"], "timing": base["timing"], "opt": base["opt"], "planckSlop": base["planckSlop"], "thresh": base["thresh"], "seed": base["seed0"].as_u64().unwrap_or(1), "flagReset": base["flagReset"], "puKinds": base["puKinds"], "puRollIn": base["puRollIn"], "timeLimitMin": base["timeLimitMin"], "capLimit": base["capLimit"], "mercy": base["mercy"], "settings": base["settings"], "physFix": base["physFix"], "isPrivate": base["isPrivate"], "brainBusy": base["brainBusy"], "queue": base["queue"], "tick": 0 });
        let js_features = js["features"].clone();
        let mut room = Room::from_setup_unchecked(w, &js, None);
        room.ct_take(ct, base);
        if let Some(pw) = pit.as_ref() {
            room.sim.pit_bodies = pw.balls.clone();
        }
        room.pit = pit;
        // (every layer's cannons, numbered across them all, each on its floor: cannon.rs)
        room.cannons = super::cannon::cannons_of_layers(&defs, &grids);
        // (and the free cannons after them, each on its layer: pieces.ts piecesOf's `ob`, custom-layer-pieces)
        super::cannon::obj_cannons(&mut room.cannons, fo_ix.as_ref());
        let prop_floors = room.ct.as_ref().map_or_else(HashMap::new, |cw| super::contraptions::ctlayers::body_floors(cw, &room.sim));
        // (each layer's byCell: its own features, in the list's order; the room's own grid and by_cell are the ground's)
        let mut views: Vec<View> = grids.iter().map(|g| View { grid: g.clone(), by_cell: vec![vec![]; gw * gh] }).collect();
        for (i, f) in features.iter().enumerate() {
            let l = f["layer"].as_u64().unwrap_or(0) as usize;
            let (x, y) = (f["x"].as_u64().unwrap() as i32, f["y"].as_u64().unwrap() as i32);
            // (a free object's in every cell within OBJ_TOUCH of its point, freeobjs.rs)
            for k in crate::freeobjs::cells(f, x, y, gw as i32, gh as i32) {
                views[l].by_cell[k].push(i);
            }
        }
        room.by_cell = views[0].by_cell.clone();
        room.grid = grids[0].clone();
        room.infect = infect::create(map, base);
        room.trails = trails::create(map, &grids[0], base);
        room.knock = knock::create(map, &grids[0]);
        // (water tiles on any layer and pools on theirs, water.rs)
        room.water = water::create_layered(&defs, &grids, map, ph);
        room.mini = mini::create(map);
        // (the big balls' own linear damping in the facade's cache, as Room::build sets it: an elastic band's push reads it)
        if let Some(&(h, _, _)) = hockey_puck.as_ref() {
            room.sim.bodies[h as usize].damping = hockey::HOCKEY_DAMPING;
        }
        if let Some(&(h, _, _)) = volley_ball.as_ref() {
            room.sim.bodies[h as usize].damping = super::volley::DAMPING;
        }
        if let Some(&(h, _)) = bb_puck.as_ref() {
            room.sim.bodies[h as usize].damping = super::boostball::BB_DAMPING;
        }
        room.sim.bb_puck = bb_puck.map_or(-1, |p| p.0);
        room.sim.shell = arena;
        room.hockey_take(hockey_puck);
        room.volley_take(volley_ball);
        #[cfg(test)]
        let spot = if super::boostball::LAYER_NO_SPOT.with(|o| o.get()) { None } else { super::boostball::pred_spot(base, map, gw, gh) };
        #[cfg(not(test))]
        let spot = super::boostball::pred_spot(base, map, gw, gh);
        room.bb_take(bb_puck.or(spot));
        room.belts = belts.map(|(b, frame)| {
            room.sim.obj_walls = frame;
            b
        });
        room.bumpers = bumpers.unwrap_or_default();
        room.bumpers.place(&mut room.sim);
        // (black and white holes of every layer, each pulling its own floor's balls: holes.rs)
        room.holes = holes::create(&js_features, ph, room.bumpers.cores.iter().map(|c| c.0).collect());
        room.bwalls = bwalls;
        room.bwalls_place();
        room.doors = doors;
        room.mars = mars;
        room.race = race::create(map, base);
        room.goal = goal::create(map);
        room.sim.balls_pass = room.race_no_bump();
        // (each layer's wall materials: the tile on a ball's own floor in the pre-solve)
        let mut mats: Vec<Vec<u8>> = (0..n).map(|l| mats_of(&defs[l], &grids[l])).collect();
        for l in 0..n {
            if let Some(s) = &shaped_all[l] {
                crate::wallpieces::piece_mats(s, gw, &mut mats[l]);
            }
        }
        room.sim.own_mat = own_mats.iter().copied().collect();
        room.sim.oneway = oneway.into_iter().collect();
        // (each layer's deadly drawn walls: its view's own, cad.rs DeadlyIndex)
        let deadly: Vec<Option<crate::cad::DeadlyIndex>> = shaped_all.iter().map(|s| s.as_ref().and_then(|s| crate::cad::DeadlyIndex::build(&s.drawn))).collect();
        let bouncy = map["bouncy"].as_f64().filter(|v| v.is_finite()).map_or(1.5, |v| js_round(v.min(2.0).max(1.0) * 20.0) / 20.0);
        let mk = |l: usize| Mats { w: gw as i32, h: gh as i32, grid: grids[l].clone(), mat: mats[l].clone(), rubber: num(ph, "rubberRestitution"), cushion: (num(ph, "cushionRestitution"), num(ph, "cushionFriction")), sticky: num(ph, "stickyRestitution"), bouncy };
        let floor_mats: Vec<Mats> = (0..n).map(mk).collect();
        // (springs and fans of every layer, each on its floor; magnet walls the ground's: gpieces.rs create_layers)
        room.pieces = pieces;
        room.sim.rails = rail_shapes;
        room.sim.kickers = kick_shapes;
        room.sim.loop_lm = loop_lm.into_iter().collect();
        // (a magnet wall's touch: sticky, as the ball's floor's tile reads, while the ground has magnets: sim.rs)
        let magnets = room.pieces.as_ref().map_or(false, |p| p.mag.is_some());
        room.sim.magnet_tiles = magnets;
        if mats.iter().any(|m| m.iter().any(|&x| x != 0)) || own_mats.iter().any(|m| m.1 != 0) || magnets {
            room.sim.mats = Some(mk(0));
        }
        room.grav = gravity::Grav::of(map, base);
        // (the crumbling patches' bodies, each patch's in the hazards' order, and their shapes as the walls' kind:
        // Room::build's; custom-layer-grav-hazards)
        room.traps.bodies = crumble_bodies;
        room.sim.sub_walls = crumble_shapes;
        // (a side-view gravity map: createBall's drag and the pre-solve's landing rule, as Room::build's; custom-layer-gravity)
        if let Some(g) = room.grav.as_ref() {
            room.damping = g.damping;
            room.sim.grav_y = g.g;
            room.sim.ball_stand = g.feel6;
        }
        room.caps.on = base["botPolicy"].as_bool().unwrap_or(false);
        room.rally_take(puck);
        if let Some(e) = &egg {
            e.place_posts(&mut room.sim);
        }
        room.eggs.egg = egg;
        // (each floor's sticky walls: its view's traced loops, materials, drawn walls' sticky edges and pieceOpts' strengths)
        let sp = crate::sticky::StickyPhys { zone: num(ph, "stickyZone"), pull: num(ph, "stickyPull"), slick_pull: num(ph, "slickPull"), drag: num(ph, "stickyDrag"), slick_drag: num(ph, "slickDrag"), snap: num(ph, "stickySnap") };
        let sticky: Vec<Option<crate::sticky::StickyIx>> = (0..n).map(|l| {
            let mut extra: Vec<[f64; 5]> = shaped_all[l].as_ref().map_or(vec![], |s| crate::drawn::sticky_edges(&s.drawn));
            // (the sticky and slick blocks on the ground's: stretch.ts stickyIndex reads the index on the ground's view
            // only, and there its blocks on the ground)
            if l == 0 {
                extra.extend(crate::freeobjs::sticky_edges(fo_ix.as_ref()));
            }
            crate::sticky::index(&grids[l], &mats[l], &loops_all[l], &extra, &defs[l], sp, room.ball_radius)
        }).collect();
        // (free magnet blocks' pull, on the ball's own layer: freeobjs.rs)
        room.sim.magnets = crate::freeobjs::Magnets::of(fo_ix.as_ref());
        room.sim.obj_mags = obj_mags;
        // (a side-view gravity map: every layer's ramp lips only, no ground under the balls, as Room::build's gramp: a
        // ramp tile is floor, its high edge a wall to what comes at it from beyond, each layer's on its floor; a spike
        // beside a ramp still doesn't reach a ball up it there, ramp_above on the ball's floor: custom-layer-grav-ramps)
        // (an arena with a ceiling on a gravity map keeps its flat ground, as Room::build's)
        if gravity::map_gravity(map) > 0.0 && room.sim.shell.is_none() {
            room.sim.gramp = ground.take();
        }
        room.sim.ground = ground;
        room.sim.floors = Some(Box::new(SimFloors { lm, ball: HashMap::new(), mats: floor_mats, ray: 0, sticky, props: prop_floors, stairs: stair_walls }));
        room.layers = Some(Layers { views, planes, stairs, pre: vec![], pre_foes: vec![], blast: -1, counts: [0; 4], deadly });
        // (each door's phase from its own layer's tile, so once the views are in: doors.rs)
        room.doors_place();
        room.script_create(map);
        room
    }

    /// a ball's floor (floorOfBody: 0 for one with no body)
    pub(crate) fn floor_of(&self, i: usize) -> u8 {
        self.players[i].pw.fl.floor
    }
    /// layersMeet for two players' balls
    pub(crate) fn floors_meet(&self, a: usize, b: usize) -> bool {
        self.floor_of(a) == self.floor_of(b)
    }
    /// setFloor
    pub(crate) fn set_floor(&mut self, i: usize, l: u8) {
        self.players[i].pw.fl.floor = l;
    }
    /// the layer of a player's next spot
    pub(crate) fn spot_l(&self, i: usize) -> u8 {
        self.players[i].pw.fl.spot
    }
    /// layerView's byCell: layer l's (the ground's for 0 or a map with one)
    pub(crate) fn cells_on(&self, l: u8) -> &[Vec<usize>] {
        match &self.layers {
            Some(ly) if l > 0 && (l as usize) < ly.views.len() => &ly.views[l as usize].by_cell,
            _ => &self.by_cell,
        }
    }
    /// layerView's grid: layer l's
    pub(crate) fn grid_on(&self, l: u8) -> &[Vec<char>] {
        match &self.layers {
            Some(ly) if l > 0 && (l as usize) < ly.views.len() => &ly.views[l as usize].grid,
            _ => &self.grid,
        }
    }
    /// Room.explode's floor for the pushes that follow (-1: every floor; a map with one floor ignores it)
    pub(crate) fn blast_on(&mut self, f: i32) {
        if let Some(ly) = self.layers.as_mut() {
            ly.blast = f;
        }
    }
    /// does this Room.explode push ball o (on its floor)
    pub(crate) fn blast_reaches(&self, o: usize) -> bool {
        self.layers.as_ref().map_or(true, |ly| ly.blast < 0 || self.floor_of(o) as i32 == ly.blast)
    }
    /// Room.explode's floor (-1 every floor, and on a map with one)
    pub(crate) fn blast_floor(&self) -> i32 {
        self.layers.as_ref().map_or(-1, |ly| ly.blast)
    }
    /// mapLayers.ts stairCross for a body of radius r at floor `floor`, from (x0, y0) before the step to (x1, y1): the
    /// floor it ends on (a crate's, contraptions.rs ctlayers.rs; a ball's are layers_after_step's)
    pub(crate) fn stair_cross(&self, x0: f64, y0: f64, x1: f64, y1: f64, floor: u8, r: f64) -> u8 {
        let Some(ly) = self.layers.as_ref() else { return floor };
        let fl = floor as i32;
        for s in &ly.stairs {
            let (up, down) = (s.l as i32 == fl, s.l as i32 == fl - 1);
            if !up && !down {
                continue;
            }
            let (mx, my) = (s.x as f64 + 0.5, s.y as f64 + 0.5);
            let a0 = (x0 - mx) * s.dx as f64 + (y0 - my) * s.dy as f64;
            let a1 = (x1 - mx) * s.dx as f64 + (y1 - my) * s.dy as f64;
            if if up { !(a0 <= 0.0 && a1 > 0.0) } else { !(a0 >= 0.0 && a1 < 0.0) } {
                continue;
            }
            let t = if a0 == a1 { 0.0 } else { a0 / (a0 - a1) };
            let side = if s.dx != 0 { y0 + (y1 - y0) * t - s.y as f64 } else { x0 + (x1 - x0) * t - s.x as f64 };
            if !(0.0..=1.0).contains(&side) {
                continue;
            }
            let to = if up { fl + 1 } else { fl - 1 };
            if fits_on(&ly.views[to as usize].grid, x1, y1, r - STAIR_SLOP, self.doors.tick) {
                return to as u8;
            }
        }
        floor
    }
    /// a portal's trip: to its exit's layer (a multi-layer map), and the shove's floor there (-1 on a map with one)
    pub(crate) fn portal_floor(&mut self, i: usize, to: u8) -> i32 {
        if self.layers.is_none() {
            return -1;
        }
        if self.floor_of(i) != to {
            self.layers.as_mut().unwrap().counts[3] += 1;
        }
        self.set_floor(i, to);
        // (setFloor: layerOf(floor, 0), a loop's lane gone with the trip: a gravity map's, custom-layer-gravity)
        self.players[i].gj.track = 0;
        to as i32
    }
    /// a Sitter block's shape solid only on its own layer (Some), or forgotten as it goes (None)
    pub(crate) fn sitter_floor(&mut self, sh: i32, l: Option<u8>) {
        if let Some(f) = self.sim.floors.as_mut() {
            match l {
                Some(l) => {
                    f.lm.insert(sh, 1 << l);
                }
                None => {
                    f.lm.remove(&sh);
                }
            }
        }
    }
    /// tileRules' deadly drawn walls: those of the ball's own layer (the ground's on a map with one)
    pub(crate) fn deadly_on(&self, l: u8) -> Option<&crate::cad::DeadlyIndex> {
        match &self.layers {
            Some(ly) => ly.deadly.get(l as usize).and_then(|d| d.as_ref()),
            None => self.deadly.as_ref(),
        }
    }
    /// the floor a hook's ray holds on: the ball's
    pub(crate) fn ray_floor(&mut self, i: usize) {
        let l = self.floor_of(i);
        if let Some(f) = self.sim.floors.as_mut() {
            f.ray = l;
        }
    }
    /// each ball's floor to the world (the pre-solve, the sticky walls in applyInput): before the inputs and the step
    pub(crate) fn floors_sync(&mut self) {
        // (and Dungeon's and Boss fight's foes, balls with powers of their own: dungeon.rs; custom-layer-dungeon)
        let foes = self.dg_floors();
        if let Some(f) = self.sim.floors.as_mut() {
            f.ball.clear();
            for p in self.players.iter().filter(|p| p.h >= 0) {
                f.ball.insert(p.h, p.pw.fl.floor);
            }
            for (h, l) in foes {
                f.ball.insert(h, l);
            }
        }
    }
    /// before the step: each ball's floor to the world's pre-solve, and stairsBefore (each ball on the floor, active,
    /// noted where it is)
    pub(crate) fn layers_before_step(&mut self) {
        self.floors_sync();
        let Some(ly) = self.layers.as_mut() else { return };
        ly.pre.clear();
        ly.counts[0] += self.players.iter().filter(|p| p.alive && p.pw.fl.floor != 0).count() as u32;
        if ly.stairs.is_empty() {
            return;
        }
        let mut pre = vec![];
        for k in 0..self.players.len() {
            let h = self.players[k].h;
            if h < 0 || !self.sim.body(h).active || self.airborne(k) {
                continue;
            }
            pre.push((k, self.sim.body(h).px, self.sim.body(h).py));
        }
        let foes = self.dg_stairs_pre();
        let ly = self.layers.as_mut().unwrap();
        ly.pre = pre;
        ly.pre_foes = foes;
    }
    /// stairsAfter, after iceAfter (a frozen ball where it was held): each ball that crossed a stair's middle line its
    /// way up goes up a floor, back the other way down, where the whole ball fits on the floor it goes to
    pub(crate) fn layers_after_step(&mut self, held: &[(i32, f64, f64, f64)]) {
        let Some(ly) = self.layers.as_ref() else { return };
        if ly.stairs.is_empty() {
            return;
        }
        // (the foes, each on its own as stairsAfter's loop over every ball with powers: dungeon.rs)
        let foes = std::mem::take(&mut self.layers.as_mut().unwrap().pre_foes);
        if !foes.is_empty() {
            self.dg_stairs_after(&foes);
        }
        let pre = self.layers.as_ref().unwrap().pre.clone();
        for (k, x0, y0) in pre {
            let h = self.players[k].h;
            let (x1, y1) = held.iter().find(|q| q.0 == h).map_or_else(|| (self.sim.body(h).px, self.sim.body(h).py), |q| (q.1, q.2));
            let fl = self.floor_of(k) as i32;
            let r = self.radius_of(k);
            let ly = self.layers.as_ref().unwrap();
            let mut to = fl;
            for s in &ly.stairs {
                let (up, down) = (s.l as i32 == fl, s.l as i32 == fl - 1);
                if !up && !down {
                    continue;
                }
                let (mx, my) = (s.x as f64 + 0.5, s.y as f64 + 0.5);
                let a0 = (x0 - mx) * s.dx as f64 + (y0 - my) * s.dy as f64;
                let a1 = (x1 - mx) * s.dx as f64 + (y1 - my) * s.dy as f64;
                if if up { !(a0 <= 0.0 && a1 > 0.0) } else { !(a0 >= 0.0 && a1 < 0.0) } {
                    continue;
                }
                // (where it crossed the middle line: within the stair's own width)
                let t = if a0 == a1 { 0.0 } else { a0 / (a0 - a1) };
                let side = if s.dx != 0 { y0 + (y1 - y0) * t - s.y as f64 } else { x0 + (x1 - x0) * t - s.x as f64 };
                if !(0.0..=1.0).contains(&side) {
                    continue;
                }
                let dest = if up { fl + 1 } else { fl - 1 };
                if fits_on(&ly.views[dest as usize].grid, x1, y1, r - STAIR_SLOP, self.doors.tick) {
                    to = dest;
                    break;
                }
            }
            if to != fl {
                self.layers.as_mut().unwrap().counts[if to > fl { 1 } else { 2 }] += 1;
                self.set_floor(k, to as u8);
            }
        }
    }
    /// a ball that changed floor (stairs, a portal) meets whoever it already overlaps on its new one (Room's floorWas)
    pub(crate) fn floor_touches(&mut self) {
        if self.layers.is_none() {
            return;
        }
        for i in 0..self.players.len() {
            let p = &self.players[i];
            if !p.alive || p.h < 0 {
                continue;
            }
            let fl = p.pw.fl.floor;
            if fl == p.pw.fl.was {
                continue;
            }
            self.players[i].pw.fl.was = fl;
            let (id, shape) = (self.players[i].id, self.players[i].shape);
            for o in self.sim.touching_balls(shape) {
                self.contacts.push((id, o));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn maps() -> Vec<Value> {
        [include_str!("../maps/layers-ctf.json"), include_str!("../maps/layers-nf.json"), include_str!("../maps/layers-pu.json"), include_str!("../maps/layers-pu2.json"), include_str!("../maps/layers-list.json"), include_str!("../maps/layers-list-nf.json"), include_str!("../maps/layers-cad.json")].iter().map(|s| serde_json::from_str(s).unwrap()).collect()
    }
    #[test]
    fn layered_maps_play() {
        for m in maps() {
            assert!(layered(&m) && playable(&m), "{}", m["id"]);
            // (a map's own game is custom.rs map_problem's to read, as there)
            let mut plain = m.clone();
            plain.as_object_mut().unwrap().shift_remove("game");
            assert!(super::super::rotations::playable(&plain), "{}", m["id"]);
            // (custom games take them with bots: the brain plays layers, each ball's floor on the state, brain.rs)
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::people_only_map(&m), "{}", m["id"]);
            // (the map's own pool: every powerup in it played on its floors)
            assert!(m["powerups"].as_array().map_or(true, |a| a.iter().all(|k| pu_ok(&m, k.as_str().unwrap()))));
        }
        let ok = maps().remove(0);
        // (what keeps a layered map out: a tile not ported on a layer or the ground, a layer setting not played, a layer
        // that isn't a floor or a plane, too many layers, gravity, another mode, a map script)
        let mut bad = vec![];
        // (a ball pit off the ground, a tile no map has: custom-layer-tiles and custom-layer-ramps opened the rest)
        for (l, row, c) in [(1usize, 11usize, '°'), (2, 20, '°'), (0, 11, 'Ω'), (1, 11, 'Ω')] {
            let mut d = ok.clone();
            let rows = if l == 0 { &mut d["tiles"] } else { &mut d["layers"][l - 1]["tiles"] };
            let mut r: Vec<char> = rows[row].as_str().unwrap().chars().collect();
            r[20] = c;
            rows[row] = json!(r.into_iter().collect::<String>());
            bad.push(d);
        }
        // (a layer's own rotating orbs and bumper kicks play since custom-layer-keys; a field no layer keeps doesn't)
        for (k, v) in [("gravity", json!(10)), ("kind", json!("roof"))] {
            let mut d = ok.clone();
            d["layers"][0][k] = v;
            bad.push(d);
        }
        let mut d = ok.clone();
        let extra = d["layers"][1].clone();
        d["layers"].as_array_mut().unwrap().extend([extra.clone(), extra]);
        bad.push(d);
        // (object and item kinds not played stay out of a layered map, on any layer; Hover and Tilt pads play since
        // custom-layer-items)
        // (the same map side view plays since custom-layer-grav-objects: its objects, drawn walls and pieces too)
        let mut gv = ok.clone();
        gv["gravity"] = json!(10);
        assert!(playable(&gv), "the layered map side view");
        for (k, v) in [("mode", json!("mini")), ("script", json!("on tick {")), ("objects", json!([{ "id": "b", "kind": "nosuch", "x": 5.5, "y": 5.5 }])), ("objects", json!([{ "id": "b", "kind": "item", "x": 5.5, "y": 5.5, "layer": 1, "params": { "it": "nosuch" } }]))] {
            let mut d = ok.clone();
            d[k] = v;
            bad.push(d);
        }
        // (a map script that compiles plays on a layered map, custom-layer-script)
        let mut sc = ok.clone();
        sc["script"] = json!("on tick { }");
        assert!(playable(&sc));
        for d in bad {
            assert!(!playable(&d) || !super::super::rotations::playable(&d), "{}", d);
        }
        // (free objects freeobjs.rs plays and item pads on any layer, and water tiles on any layer, play: layer_objs.rs)
        let mut d = ok.clone();
        d["objects"] = json!([{ "id": "b", "kind": "bumper", "x": 5.5, "y": 5.5 }, { "id": "w", "kind": "water", "x": 6, "y": 6, "layer": 2 }, { "id": "i", "kind": "item", "x": 5.5, "y": 5.5, "layer": 1, "params": { "it": "dash" } }]);
        let mut r: Vec<char> = d["layers"][0]["tiles"][11].as_str().unwrap().chars().collect();
        r[20] = '?';
        r[21] = '6';
        r[22] = '§';
        r[23] = 'w';
        d["layers"][0]["tiles"][11] = json!(r.into_iter().collect::<String>());
        d["layers"][0]["conveyorSpeed"] = json!({ "21,11": 2 });
        d["objects"].as_array_mut().unwrap().push(json!({ "id": "c", "kind": "conveyor", "x": 6, "y": 6, "layer": 2 }));
        d["objects"].as_array_mut().unwrap().push(json!({ "id": "h", "kind": "blackhole", "x": 7, "y": 6, "layer": 1 }));
        d["layers"][0]["holes"] = json!({ "23,11": { "k": 2 } });
        assert!(playable(&d) && super::super::rotations::playable(&d));
        // (map settings on a layered map: rotating orbs and bumper kicks on the ground and a layer, spawn weights,
        // unclaimed orbs changing, Team sling, Tethers, Jump, course timed runs and boost pads: custom-layer-keys)
        let mut ks = ok.clone();
        ks["layers"][0]["puRotate"] = json!({ "29,7": 8 });
        ks["layers"][0]["bumperKick"] = json!({ "17,13": 0.6 });
        for (k, v) in [("puRotate", json!({ "29,9": 10 })), ("puReroll", json!(true)), ("sling", json!(true)), ("tether", json!("locked")), ("jump", json!(true)), ("timedRuns", json!({ "kind": "course" })), ("marks", json!([{ "k": "boost", "x": 12.5, "y": 12.5 }])), ("bumperKick", json!({ "16,6": 1.8 })), ("spawnAll", json!({ "r": 1.5 })), ("spawnOpts", json!({ "3,4": { "w": 80 } })), ("boost", json!(true)), ("boostInf", json!(true)), ("place", json!({ "w": 12, "h": 9, "items": [] }))] {
            ks[k] = v;
        }
        assert!(playable(&ks) && super::super::rotations::playable(&ks));
        // (the hazards on any layer play: their tiles, settings, objects and tracks, trapslayers.rs)
        let mut hz = ok.clone();
        let mut r: Vec<char> = hz["layers"][1]["tiles"][20].as_str().unwrap().chars().collect();
        r[20] = '¦';
        r[21] = '÷';
        hz["layers"][1]["tiles"][20] = json!(r.into_iter().collect::<String>());
        hz["layers"][1]["traps"] = json!({ "20,20": { "dir": 2, "mode": "timed" } });
        hz["traps"] = json!({ "3,3": { "dir": 1 } });
        hz["tracks"] = json!([{ "id": "a", "pts": [[3, 3], [6, 3]], "layer": 2 }]);
        hz["objects"] = json!([{ "id": "s", "kind": "saw", "x": 5.5, "y": 5.5, "layer": 2, "params": { "track": "a" } }, { "id": "c", "kind": "crusher", "x": 5.5, "y": 5.5, "layer": 1 }]);
        assert!(playable(&hz) && super::super::rotations::playable(&hz));
        // (props on any floor play, a movable block on a layer: ctlayers.rs; a bumper post with them too since rs-lprops)
        let mut pr = ok.clone();
        pr["tiles"] = json!(pr["tiles"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().replace('O', ".")).collect::<Vec<_>>());
        pr["layers"][0]["tiles"] = json!(pr["layers"][0]["tiles"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().replace('O', ".")).collect::<Vec<_>>());
        pr["contraptions"] = json!([{ "id": "k", "kind": "crate", "x": 16.5, "y": 11.5, "angle": 0, "layer": 1 }]);
        pr["objects"] = json!([{ "id": "b", "kind": "block", "x": 5.5, "y": 5.5, "angle": 0, "layer": 2, "params": { "mov": 1 } }]);
        assert!(playable(&pr) && super::super::rotations::playable(&pr));
        let mut bp = pr.clone();
        bp["layers"][0]["tiles"] = ok["layers"][0]["tiles"].clone();
        assert!(super::super::rotations::playable(&bp));
        // (rs-lprops: props beside any tile or object on a layer, and props on a gravity map with layers: the test maps)
        for n in ["lct-water-a", "lct-owhite-b", "lct-ramp-a", "lct-hz191-b", "lct-conv-a", "gct-lgrav-ctf", "gct-lgrav-knock", "gct-lgrav-haz-ctf", "wlprop-ctf", "lmovd-ctf"] {
            let m: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{n}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
            assert!(playable(&m) && (super::super::rotations::playable(&m) || super::super::rotations::mode_playable(&m)), "{n}");
            // (people only: bots there are the brain's question, Knockout's on a gravity map with props refused on both rooms)
            assert_eq!(super::super::custom::map_problem_with(&m, false), None, "{n}");
            // (a layer's movable drawn shape alone is a prop too, movable.ts hasMovables)
            assert!(super::super::contraptions::has_props(&m), "{n}");
        }
        // (rs-water: water pools on a gravity map with layers; water under Boostball's and Skate rink's ceiling)
        for n in ["wlgrav-pool", "wlgrav-pool-nf", "wboost-water", "wskate-water"] {
            let m: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{n}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
            assert_eq!(super::super::custom::map_problem_with(&m, false), None, "{n}");
        }
        // (on a map with one layer an object off the ground still keeps it out)
        let mut one = d.clone();
        one.as_object_mut().unwrap().shift_remove("layers");
        assert!(!super::super::rotations::playable(&one));
        // (an empty setting is no setting; a layer's own pool settings are)
        let mut d = ok.clone();
        d["layers"][0]["traps"] = json!({});
        d["layers"][1]["holes"] = json!(null);
        assert!(playable(&d));
    }
    /// every layered test map with objects, belts, holes, bands, map balls, hazards, props or cannons and a ball pit opens
    /// as a custom game: the whole map check a custom
    /// game makes (custom.rs map_problem: rotations.rs playable with layers.rs playable inside), and a public room's
    #[test]
    fn layered_object_maps_open_as_custom_games() {
        for text in [include_str!("../maps/lobj-ctf.json"), include_str!("../maps/lobj-nf.json"), include_str!("../maps/lbelt-ctf.json"), include_str!("../maps/lbelt-nf.json"), include_str!("../maps/lhole-ctf.json"), include_str!("../maps/lhole-nf.json"), include_str!("../maps/lband-ctf.json"), include_str!("../maps/lband-nf.json"), include_str!("../maps/lball-ctf.json"), include_str!("../maps/lball-nf.json"), include_str!("../maps/lhaz-ctf.json"), include_str!("../maps/lhaz-nf.json"), include_str!("../maps/lprop-ctf.json"), include_str!("../maps/lprop-nf.json"), include_str!("../maps/lcan-ctf.json"), include_str!("../maps/lcan-nf.json"), include_str!("../maps/ltile-ctf.json"), include_str!("../maps/ltile-nf.json"), include_str!("../maps/lpad-ctf.json"), include_str!("../maps/lramp-ctf.json"), include_str!("../maps/lramp-nf.json"), include_str!("../maps/lrspk-ctf.json"), include_str!("../maps/lkey-ctf.json"), include_str!("../maps/lkey-nf.json"), include_str!("../maps/ljump-ctf.json"), include_str!("../maps/ljump-nf.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m), "{} layers", m["id"]);
            assert!(super::super::rotations::playable(&m), "{} rotations", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
        }
        // (Hangout on a layered map, a custom game's mode (rotations.rs mode_playable): custom-layer-hang)
        for text in [include_str!("../maps/lhang-tile.json"), include_str!("../maps/lhang-ramp.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::rotations::mode_playable(&m), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
        }
        // (Reach the goal on a layered map: its settings, goals and coins (marks, by place), custom-layer-goal)
        for text in [include_str!("../maps/lgoal-walls.json"), include_str!("../maps/lgoal-coins.json"), include_str!("../maps/lgoal-first.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::rotations::mode_playable(&m), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            // (with bots: the goal's brain, each ball's floor on the state, modebrain.rs)
            assert!(super::super::modebrain::brain_mode_map(&m) && !super::super::peopleonly::bots_need_backup(&m, true), "{}", m["id"]);
        }
        // (knock on a layered map, its bots the brain's: custom-layer-knock)
        for text in [include_str!("../maps/lknock-sumo.json"), include_str!("../maps/lknock-clover.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::rotations::mode_playable(&m), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::bots_need_backup(&m, true), "{}", m["id"]);
        }
        // (infect on a layered map, its bots the brain's: custom-layer-infect)
        for text in [include_str!("../maps/linf-tile.json"), include_str!("../maps/linf-ramp.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::rotations::mode_playable(&m), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::bots_need_backup(&m, true), "{}", m["id"]);
        }
        // (trails on a layered map, its bots the brain's: custom-layer-trails)
        for text in [include_str!("../maps/ltra-tile.json"), include_str!("../maps/ltra-ramp.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::rotations::mode_playable(&m), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::bots_need_backup(&m, true), "{}", m["id"]);
        }
        // (race on a layered map, its bots the brain's: custom-layer-race)
        for text in [include_str!("../maps/lrace-loop.json"), include_str!("../maps/lrace-ramp.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::rotations::mode_playable(&m), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::bots_need_backup(&m, true), "{}", m["id"]);
        }
        // (Eggball, Frisbee and Rally on a layered map, their ball's tile on the ground or only up on a layer, bots from the
        // brain (peopleonly.rs egg_bots): custom-layer-balls-modes)
        for text in [include_str!("../maps/legg-tile.json"), include_str!("../maps/legg-up.json"), include_str!("../maps/ldisc-tile.json"), include_str!("../maps/ldisc-up.json"), include_str!("../maps/lrally-tile.json"), include_str!("../maps/lrally-up.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::rotations::mode_playable(&m), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::people_only_map(&m), "{}", m["id"]);
        }
        // (mini on a layered map, its bots the brain's: custom-layer-minis)
        for text in [include_str!("../maps/lmini-knockout.json"), include_str!("../maps/lmini-spleef.json"), include_str!("../maps/lmini-potato.json"), include_str!("../maps/lmini-redlight.json"), include_str!("../maps/lmini-keepaway.json"), include_str!("../maps/lmini-freeze.json"), include_str!("../maps/lmini-gold.json"), include_str!("../maps/lmini-chairs.json"), include_str!("../maps/lmini-paint.json"), include_str!("../maps/lmini-memory.json"), include_str!("../maps/lmini-hockey.json"), include_str!("../maps/lmini-dodge.json"), include_str!("../maps/lmini-wisp.json"), include_str!("../maps/lmini-koth.json"), include_str!("../maps/lmini-joust.json"), include_str!("../maps/lmini-survival.json"), include_str!("../maps/lmini-simon.json"), include_str!("../maps/lmini-jugg.json"), include_str!("../maps/lmini-gungame.json"), include_str!("../maps/lmini-arrows.json"), include_str!("../maps/lmini-deatharrows.json"), include_str!("../maps/lmini-herd.json"), include_str!("../maps/lmini-bowling.json"), include_str!("../maps/lmini-cannons.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::rotations::mini_map_ok(&m), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::bots_need_backup(&m, true), "{}", m["id"]);
        }
        // (Tilt maze on a plane and on a floor, and the floor's tilt on a capture the flag map with layers; never on a gravity
        // map's layers: custom-layer-tilt)
        // (Dungeon on a plane and on a floor, a saw on the floor; nothing but its own row's tiles and the stairs on a layer:
        // custom-layer-dungeon)
        for text in [include_str!("../maps/lmini-dungeon.json"), include_str!("../maps/lmini-dungeon-floor.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::rotations::mini_map_ok(&m), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            let mut f = m.clone();
            let row = f["layers"][0]["tiles"][30].as_str().unwrap().replacen('.', "0", 1);
            f["layers"][0]["tiles"][30] = json!(row);
            assert!(!super::super::rotations::mini_map_ok(&f), "a fan on a dungeon layer");
        }
        // (Boss fight with its gravity off on a plane and on a floor, custom-layer-bossfight; its side-view pit with layers
        // plays since custom-layer-grav-boss, grav_boss_layered_maps_play)
        for text in [include_str!("../maps/lmini-boss.json"), include_str!("../maps/lmini-boss-floor.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::rotations::mini_map_ok(&m), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            let mut g = m.clone();
            g["gravity"] = json!(11);
            assert!(super::super::rotations::mini_map_ok(&g), "a side-view boss fight's layers");
        }
        // (the gravity games on a side-view map with layers, people only there as any mini-game on a gravity map of two
        // layers, and with their gravity off; Volleyball's ball made, its net at the map's middle: custom-layer-grav-minis)
        for (text, side) in [(include_str!("../maps/lmini-hoops.json"), true), (include_str!("../maps/lmini-volley.json"), true), (include_str!("../maps/lmini-heavy.json"), true), (include_str!("../maps/lmini-ledges.json"), true), (include_str!("../maps/lflat-hoops.json"), false), (include_str!("../maps/lflat-volley.json"), false), (include_str!("../maps/lflat-ledges.json"), false)] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::rotations::mini_map_ok(&m), "{}", m["id"]);
            assert_eq!(super::super::gravity::map_gravity(&m) > 0.0, side, "{}", m["id"]);
            // (bots on and off it opens here: its bots seated since tsoff-7, custom-lgrav-bots, gravbrain.rs)
            let mut g = m.clone();
            g["game"] = json!({ "bots": false });
            assert_eq!(super::super::custom::map_problem(&g), None, "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::bots_need_backup(&m, true), "{}", m["id"]);
            // (another mode's or game's settings still keep a side-view map's layers out)
            let mut o = m.clone();
            o["mini"] = json!("keepaway");
            assert!(!side || !playable(&o), "{}", m["id"]);
        }
        let mut v: Value = serde_json::from_str(include_str!("../maps/lmini-volley.json")).unwrap();
        v["mini"] = json!("hoops");
        assert!(playable(&v));
        // (and Curling, its stones on the ground and on a floor, bumper posts on both: custom-layer-curling)
        for text in [include_str!("../maps/lmini-tilt.json"), include_str!("../maps/lmini-tilt-floor.json"), include_str!("../maps/lmini-curling.json"), include_str!("../maps/lmini-curling-up.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::rotations::mini_map_ok(&m), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::bots_need_backup(&m, true), "{}", m["id"]);
        }
        let tc: Value = serde_json::from_str(include_str!("../maps/ltilt-ctf.json")).unwrap();
        assert!(playable(&tc) && super::super::rotations::playable(&tc));
        let mut tg = tc.clone();
        tg["gravity"] = json!(10);
        assert!(!playable(&tg));
        // (a side-view gravity map with layers: its tiles, pieces, water, sand and cannons each on its floor, in capture the
        // flag, neutral flag, Eggball, Frisbee, Rally and Hangout, Box and Nimble movement, checkpoints; bots from the
        // brain with the gravity block, gravbrain.rs: custom-layer-gravity)
        for text in [include_str!("../maps/lgrav-ctf.json"), include_str!("../maps/lgrav-nf.json"), include_str!("../maps/lgrav-tiles.json"), include_str!("../maps/lgrav-pieces-ctf.json"), include_str!("../maps/lgrav-pieces-nf.json"), include_str!("../maps/lgrav-wet.json"), include_str!("../maps/lgrav-egg.json"), include_str!("../maps/lgrav-disc.json"), include_str!("../maps/lgrav-rally.json"), include_str!("../maps/lgrav-hang.json"), include_str!("../maps/lgrav-box.json"), include_str!("../maps/lgrav-nimble.json"), include_str!("../maps/lgrav-cpteam.json"), include_str!("../maps/lgrav-cppick.json"), include_str!("../maps/lgrav-zones.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && (super::super::rotations::playable(&m) || super::super::rotations::mode_playable(&m)), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::people_only_map(&m), "{}", m["id"]);
            assert!(m["powerups"].as_array().map_or(true, |a| a.iter().all(|k| pu_ok(&m, k.as_str().unwrap()))), "{}", m["id"]);
        }
        // (the map's own abilities, Team sling, Tethers, timed runs and mode pieces (custom-layer-grav-keys): maps/lgrav-keys-ctf, lgrav-keys-nf, lgrav-keys-pieces, lgrav-keys-egg)
        for text in [include_str!("../maps/lgrav-keys-ctf.json"), include_str!("../maps/lgrav-keys-nf.json"), include_str!("../maps/lgrav-keys-pieces.json"), include_str!("../maps/lgrav-keys-egg.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && (super::super::rotations::playable(&m) || super::super::rotations::mode_playable(&m)), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::people_only_map(&m), "{}", m["id"]);
        }
        // (black and white holes and conveyors, each on its floor (custom-layer-grav-pushes): maps/lgrav-push-ctf, lgrav-push-nf, lgrav-push-egg)
        for text in [include_str!("../maps/lgrav-push-ctf.json"), include_str!("../maps/lgrav-push-nf.json"), include_str!("../maps/lgrav-push-egg.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && (super::super::rotations::playable(&m) || super::super::rotations::mode_playable(&m)), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::people_only_map(&m), "{}", m["id"]);
        }
        // (the hazards, each on its floor, and their free objects (custom-layer-grav-hazards): maps/lgrav-haz-ctf, lgrav-haz-nf, lgrav-haz-hang, lgrav-haz-pound)
        for text in [include_str!("../maps/lgrav-haz-ctf.json"), include_str!("../maps/lgrav-haz-nf.json"), include_str!("../maps/lgrav-haz-hang.json"), include_str!("../maps/lgrav-haz-pound.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && (super::super::rotations::playable(&m) || super::super::rotations::mode_playable(&m)), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::people_only_map(&m), "{}", m["id"]);
        }
        // (the ground's ball pit (custom-layer-grav-pit): maps/lgrav-pit-ctf, lgrav-pit-nf, lgrav-pit-egg)
        for text in [include_str!("../maps/lgrav-pit-ctf.json"), include_str!("../maps/lgrav-pit-nf.json"), include_str!("../maps/lgrav-pit-egg.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && (super::super::rotations::playable(&m) || super::super::rotations::mode_playable(&m)), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::people_only_map(&m), "{}", m["id"]);
        }
        // (ramps, lips only, each layer's on its floor (custom-layer-grav-ramps): maps/lgrav-ramp-ctf, lgrav-ramp-nf, lgrav-ramp-rally)
        for text in [include_str!("../maps/lgrav-ramp-ctf.json"), include_str!("../maps/lgrav-ramp-nf.json"), include_str!("../maps/lgrav-ramp-rally.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && (super::super::rotations::playable(&m) || super::super::rotations::mode_playable(&m)), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::people_only_map(&m), "{}", m["id"]);
        }
        // (Infection, Light trails, Knockout and Race (custom-layer-grav-modes): maps/lgrav-infect, lgrav-trails, lgrav-knock, lgrav-race)
        for text in [include_str!("../maps/lgrav-infect.json"), include_str!("../maps/lgrav-trails.json"), include_str!("../maps/lgrav-knock.json"), include_str!("../maps/lgrav-race.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && (super::super::rotations::playable(&m) || super::super::rotations::mode_playable(&m)), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
            assert!(!super::super::peopleonly::people_only_map(&m), "{}", m["id"]);
        }
        // (what still keeps a layered gravity map out: free objects other than the hazards', drawn walls, Reach the goal,
        // a mode not in GRAV_LAYER_MODES)
        let g: Value = serde_json::from_str(include_str!("../maps/lgrav-ctf.json")).unwrap();
        // (a ball pit plays on the ground only, as on a top-down layered map: custom-layer-grav-pit)
        for l in [0usize, 1] {
            let mut d = g.clone();
            let rows = if l == 0 { &mut d["tiles"] } else { &mut d["layers"][0]["tiles"] };
            let mut r: Vec<char> = rows[21].as_str().unwrap().chars().collect();
            r[20] = '°';
            rows[21] = json!(r.into_iter().collect::<String>());
            assert_eq!(playable(&d), l == 0, "a pit on layer {}", l);
        }
        // (free objects, drawn walls, wall pieces and Reach the goal play there since custom-layer-grav-objects; a
        // mini-game not of GRAV_LAYER_MINIS doesn't)
        for (k, v) in [("objects", json!([{ "id": "b", "kind": "bumper", "x": 5.5, "y": 5.5 }])), ("drawn", json!([{ "pts": [[3.0, 3.0], [4.0, 4.0]] }])), ("shapes", json!({ "5,5": "pillar2:0" })), ("goal", json!({ "time": 60, "clear": "walls" }))] {
            let mut d = g.clone();
            d[k] = v;
            // (Reach the goal there with its bots too since tsoff-7, custom-lgrav-bots: gravbrain.rs grav_goal_bots)
            if k == "goal" {
                d["marks"] = json!([{ "k": "goal", "x": 41.5, "y": 2.5 }]);
                assert_eq!(super::super::custom::map_problem(&d), None);
            }
            assert!(playable(&d) && super::super::custom::map_problem_with(&d, false).is_none(), "{}", k);
        }
        let mut d = g.clone();
        d["mode"] = json!("mini");
        assert!(!playable(&d) || super::super::custom::map_problem(&d).is_some(), "a mini-game of no row there");
        for text in [include_str!("../maps/lgfree-ctf.json"), include_str!("../maps/lgpieces-ctf.json"), include_str!("../maps/lgfree-nf.json"), include_str!("../maps/lgdrawn-ctf.json"), include_str!("../maps/lgshapes-ctf.json"), include_str!("../maps/lgdrawn-nf.json"), include_str!("../maps/lggoal-ctf.json"), include_str!("../maps/lggoal-coins.json"), include_str!("../maps/lggoal-first.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::custom::map_problem_with(&m, false).is_none(), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
        }
        // (Hover and Tilt pads, tilt switches and free kickers on any layer, custom-layer-items)
        for text in [include_str!("../maps/litem-ctf.json"), include_str!("../maps/litem-nf.json"), include_str!("../maps/litem-hover.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::rotations::playable(&m), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
        }
        // (free springs, fans, low gravity and flip zones, rails and cannons on any layer, custom-layer-pieces)
        for text in [include_str!("../maps/lpiece-ctf.json"), include_str!("../maps/lpiece-nf.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(playable(&m) && super::super::rotations::playable(&m), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(&m), None, "{}", m["id"]);
        }
        // (a ball pit on a layer above the ground keeps a map out: pits are the ground's)
        let mut up: Value = serde_json::from_str(include_str!("../maps/lcan-ctf.json")).unwrap();
        let mut r: Vec<char> = up["layers"][1]["tiles"][20].as_str().unwrap().chars().collect();
        r[30] = '°';
        up["layers"][1]["tiles"][20] = json!(r.into_iter().collect::<String>());
        assert!(!playable(&up));
        // (a band on a map with one layer plays too, rust-gravity-15: belts.rs, recordings grav15/g1)
        let mut one: Value = serde_json::from_str(include_str!("../maps/objects-ctf.json")).unwrap();
        one["objects"].as_array_mut().unwrap().push(json!({ "id": "bd", "kind": "band", "x": 9, "y": 9, "w": 2 }));
        assert!(super::super::rotations::playable(&one));
        assert_eq!(super::super::custom::map_problem(&one), None);
    }
    #[test]
    fn a_layers_own_view() {
        let def = json!({ "tiles": ["#####", "#r.R#", "#####"], "spawnZones": [{ "team": 1, "x": 2, "y": 1 }], "links": [], "portals": [], "tileTeam": { "1,1": 3 }, "spawnAll": { "r": 2 },
            "layers": [{ "kind": "floor", "tiles": ["###", "#.b"], "tileTeam": { "2,1": 4 } }] });
        let g = layer_def(&def, 0);
        assert!(g.get("layers").is_none() && g.get("links").is_none() && g.get("portals").is_none() && g["spawnZones"].is_array() && g["tileTeam"]["1,1"] == 3);
        let l = layer_def(&def, 1);
        // (rows the ground's size, missing cells and rows wall; its own settings, the map's rules; no spawn areas)
        assert_eq!(l["tiles"], json!(["###__", "#.b##", "#####"].iter().map(|r| r.replace('_', "#")).collect::<Vec<_>>()));
        assert_eq!(l["tileTeam"], json!({ "2,1": 4 }));
        assert_eq!(l["spawnAll"], json!({ "r": 2 }));
        assert!(l.get("spawnZones").is_none());
        assert_eq!(layer_count(&def), 2);
    }
    #[test]
    fn stairs_both_ways() {
        let g = |rows: &[&str]| -> Vec<Vec<char>> { rows.iter().map(|r| r.chars().collect()).collect() };
        // (up on the ground to the floor above; down on the floor, the stair up from the ground facing back; a stair
        // with no layer to lead to is none)
        let grids = vec![g(&["#}#»#"]), g(&["#«#}#"])];
        let s = stairs_of(&grids);
        assert_eq!(s.len(), 2);
        assert_eq!((s[0].x, s[0].dx, s[0].dy, s[0].l), (1, 1, 0, 0));
        assert_eq!((s[1].x, s[1].dx, s[1].dy, s[1].l), (1, 1, 0, 0));
        // (a ball fits where no wall, corner, post or shut-first button wall is under it)
        let v = g(&["#####", "#...#", "#.O.#", "#d..#", "#####"]);
        assert!(fits_on(&v, 3.5, 1.5, 0.35, 0));
        assert!(!fits_on(&v, 2.5, 2.5, 0.35, 0));
        assert!(!fits_on(&v, 1.5, 3.5, 0.35, 0));
        assert!(!fits_on(&v, 1.2, 1.5, 0.35, 0));
        assert!(!fits_on(&v, -1.0, 1.5, 0.35, 0));
        // (a timed door in the way only while it's shut: a 't' open its first 3 s, a 'T' shut then)
        let d = g(&["#####", "#.tT#", "#####"]);
        assert!(fits_on(&d, 2.5, 1.5, 0.35, 0) && !fits_on(&d, 2.5, 1.5, 0.35, 180));
        assert!(!fits_on(&d, 3.5, 1.5, 0.35, 0) && fits_on(&d, 3.5, 1.5, 0.35, 180));
    }
    #[test]
    fn links_and_trips_across_layers() {
        let def = json!({ "mode": "ctf", "tiles": ["#####", "#xp.#", "#####"],
            "layers": [{ "kind": "floor", "tiles": ["#####", "#gp@#", "#####"] }, { "kind": "plane", "tiles": ["#####", "#.p.#", "#####"] }],
            "links": [{ "button": [1, 1], "targets": [[1, 1, 1], [3, 1, 1], [3, 1, 5]] }],
            "portals": [[[2, 1], [2, 1, 1]]], "oneWay": [[[2, 1, 1], [2, 1, 2]], [[2, 1, 1], [2, 1]]], "oneWayWeight": { "2,1:1>2,1:2": 3 } });
        let grids: Vec<Vec<Vec<char>>> = (0..3).map(|l| layer_def(&def, l)["tiles"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().chars().collect()).collect()).collect();
        let mut f = vec![];
        for l in 0..3 {
            tile_feats(&layer_def(&def, l), &grids[l], l, &mut f);
        }
        resolve_links(&def, &mut f, 3, 5, 3);
        let ty: Vec<(&str, u64)> = f.iter().map(|x| (x["type"].as_str().unwrap(), x["layer"].as_u64().unwrap_or(0))).collect();
        assert_eq!(ty, vec![("button", 0), ("portal", 0), ("gate", 1), ("portal", 1), ("bomb", 1), ("portal", 2)]);
        // (the button works the gate and the bomb upstairs; a cell on a layer the map hasn't finds nothing)
        assert_eq!(f[0]["targets"], json!([2, 4]));
        // (the pair: up and back; then the upper portal's two trips by weight, the likeliest standing for it)
        assert_eq!((f[1]["to"].clone(), f[1]["toLayer"].clone(), f[1]["pair"].clone()), (json!([2, 1]), json!(1), json!(3)));
        assert_eq!(f[3]["exits"], json!([{ "to": [2, 1], "w": 3.0, "pair": 5, "toLayer": 2 }, { "to": [2, 1], "w": 1.0, "pair": 1 }]));
        assert_eq!((f[3]["to"].clone(), f[3]["toLayer"].clone(), f[3]["pair"].clone()), (json!([2, 1]), json!(2), json!(5)));
    }
    /// custom-layer-shell: an arena with a ceiling over a map with layers (any mode), Boostball and Skate rink on one
    #[test]
    fn shell_layered_maps_play() {
        let maps: Vec<Value> = [include_str!("../maps/lshell-ctf.json"), include_str!("../maps/lshell-boost.json"), include_str!("../maps/lshell-skate.json"), include_str!("../maps/lshell-ramps-ctf.json"), include_str!("../maps/lshell-grav-ctf.json"), include_str!("../maps/lshell-egg.json"), include_str!("../maps/lshell-hockey.json"), include_str!("../maps/lshell-rally.json"), include_str!("../maps/lshell-infect.json"), include_str!("../maps/lshell-bowl.json"), include_str!("../maps/lshell-plane-ctf.json")].iter().map(|s| serde_json::from_str(s).unwrap()).collect();
        for m in &maps {
            assert!(layered(m) && playable(m), "{}", m["id"]);
            assert_eq!(super::super::custom::map_problem(m), None, "{}", m["id"]);
        }
        // (Boostball and Skate rink keep their arena's tiles on every layer: a portal on the balcony, or a free object,
        // keeps the map out as on one floor; another game's arena on a layered map stays out, as on one floor: SHELL_OUT)
        let boost = maps[1].clone();
        let mut d = boost.clone();
        let mut r: Vec<char> = d["layers"][0]["tiles"][8].as_str().unwrap().chars().collect();
        r[25] = 'p';
        d["layers"][0]["tiles"][8] = json!(r.into_iter().collect::<String>());
        assert!(super::super::custom::map_problem(&d).is_some());
        let mut d = boost.clone();
        d["objects"] = json!([{ "kind": "sign", "x": 30, "y": 8, "layer": 1, "params": { "text": "hi" } }]);
        assert!(super::super::custom::map_problem(&d).is_some());
        let mut d = boost;
        d["mini"] = json!("tilt");
        assert!(super::super::custom::map_problem(&d).is_some());
        // (and a layer setting no layer keeps: as before)
        let mut d = maps[0].clone();
        d["layers"][0]["shell"] = maps[0]["shell"].clone();
        assert!(!playable(&d));
    }
    /// custom-layer-grav-boss: Boss fight on its side-view map with layers, its bots from the brain (not people only)
    #[test]
    fn grav_boss_layered_maps_play() {
        for t in [include_str!("../maps/lmini-boss-grav.json"), include_str!("../maps/lmini-boss-grav-floor.json")] {
            let m: Value = serde_json::from_str(t).unwrap();
            assert!(layered(&m) && playable(&m), "{}", m["id"]);
            assert!(super::super::gravbrain::grav_block_mini(&m) && super::super::modebrain::brain_mode_map(&m), "{}", m["id"]);
            assert!(!super::super::peopleonly::people_only_map(&m), "{}", m["id"]);
            let mut on = m.clone();
            on["game"]["bots"] = json!(true);
            assert_eq!(super::super::custom::map_problem(&on), None, "{}", m["id"]);
        }
    }
}
