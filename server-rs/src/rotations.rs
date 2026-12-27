use super::nextgame::{MapEntry, Next};
use serde_json::Value;

/// the tiles tb-rooms plays (Room::build, mapgrid.rs): floor, ice, walls (plain, rubber =, cushion ~, sticky &, slick $),
/// corner pieces, empty space, the features, the ramps (air.rs: > < ^ v and the diagonals A F Z X), mud, the
/// conveyors (belts.rs: 6 4 8 2 and the diagonals f y l a), sand (§), bumper posts (O: bumpers.rs), low walls and button
/// walls (bwalls.rs: _ d D), springs and fans (5 0: gpieces.rs), the hazards (traps.rs: lasers ¦, spike traps ¨, saws ¤,
/// crushers ¬, crumbling floor ÷, the shock floor z; spikes.rs: spike blocks £ ¢ ¥ and switches ¡ ¿ ©), water (?: water.rs),
/// black and white holes (G w: holes.rs)
const TILES: &str = concat!(
    ".i# 7913=~&$rbRBomn@xgkUIJKhj*Y%[]()±pQ><^vAFZXu6482fyla§O_dD50¦¨¤¬÷z£¢¥¡¿©?GwV°",
    // (rust-tiles: one-way walls, oneway.rs)
    "EWNSLHCM",
    // (rust-tiles-2: timed doors, doors.rs)
    "tT",
    // (rust-tiles-2: swap pads, swappad.rs)
    "-",
    // (rust-tiles-2: portal exits, a feature only)
    "P",
    // (rust-tiles-2: checkpoints and the egg's tile, features only on a top-down capture map, and the gravity pieces'
    // tiles, plain floor top-down: gpieces.rs)
    "ceqs:|/,",
    // (rust-tiles-2: magnet walls, pulling top-down too: gpieces.rs)
    "+",
    // (rust-gaps-2: stairs on a map of one floor: nothing reads them without a floor above, map.ts)
    "}{!;»«¯¸",
);
/// the tiles tb-rooms plays on a side-view gravity map (gravity.rs): the ones its recordings cover (walls, corners,
/// sticky and slick walls, flags, spawns, boosts, bombs, spikes, orbs; springs, fans, checkpoints, crumbling floor,
/// gravity zones), one group a line (and the hazards' free objects, PLAYED_OBJ: objects_ok)
const GRAV_TILES: &str = concat!(
    ".# 7913&$rbRBomn@*%50c÷:|",
    // (rust-gravity-4: the neutral flag and end zones, ice and mud, rubber and cushion walls, speed tiles, gates and
    // their buttons, button walls and low walls)
    "Y[]iu=~()±xgkhjUIJKdD_",
    // (rust-gravity-5: grind rails and kickers, gpieces.rs; bumper posts, bumpers.rs; magnet walls; loops)
    "/,O+qs",
    // (rust-gravity-7: water and sand, gwet.rs; cannons, cannon.rs)
    "?§V°",
    // (rust-gravity-8: portals, conveyors, black and white holes, the ramps (their lips only, no ground: room.rs), the
    // hazards: lasers, spike traps, saws, crushers, the shock floor, spike blocks and their switches, traps.rs)
    "p6482fylaGw><^vAFZX¦¨¤¬z£¢¥¡¿©",
    // (rust-gravity-13: one-way walls, oneway.rs, the same on a gravity map)
    "EWNSLHCM",
    // (rust-gravity-15: timed doors, swap pads and portal exits, the same code as top-down)
    "tT-P",
    // (rust-gaps-2: stairs on a map of one floor, as top-down; the egg's tile and Rally's ball on a map of another mode,
    // features nothing reads there: egg.rs and rally.rs make them in their own modes only)
    "}{!;»«¯¸Qe",
);
/// MapDef fields tb-rooms reads, and the ones that change nothing in play (names, credits, looks)
/// (wallMat: the walls' and corners' materials; bouncy: bouncy walls' push; pieceOpts: here only a sticky tile's
/// strength and a sand tile's depth, k, and sand's colour, since every other piece's tile keeps a map out;
/// conveyorSpeed: the belts' speeds, belts.rs; collisions and tagging: a custom game's defaults, ballrules.rs, never a
/// public game's: admit; shapes: wall pieces, wallpieces.rs; abilities: a custom game's set,
/// abilities.rs, never a public game's; traps and tracks: the hazards' settings and tracks, traps.rs;
/// boost and boostInf: Boost, boost.rs, never a public game's; marks: only boost pads, boost.rs; holes: the holes' k and
/// reach, holes.rs; puRotate and puReroll: rotating orbs and unclaimed orbs changing, purules.rs; sling: Team sling, teammech.rs; tether: Tethers, tether.rs)
/// (gravity, checkpoints, checkpointPick: a gravity map's, gravity.rs and cps.rs; gravityStyle Nimble or Box movement,
/// boxy.rs)
const KEYS: &[&str] = &[
    "boost", "boostInf", "traps", "tracks", "abilities", "holdWin", "puMystery", "conveyorSpeed", "gravity", "checkpoints", "checkpointPick", "gravityStyle", "id", "name", "author", "mode", "description", "tiles", "links", "portals", "oneWay", "oneWayWeight", "tileTeam", "portalRest", "portalRestAll", "tileRest", "puPick", "puPickAll", "buttonHold", "buttonHoldAll", "spawnZones", "scoreIn", "powerups", "editors", "wallMat", "bouncy", "pieceOpts", "collisions", "tagging", "shapes", "terrain", "holes",
    // (rust-tiles-3: each bumper tile's own kick, bumpers.rs tile_kicks)
    "bumperKick",
    // (rust-tiles-3: each spawn tile's own radius and weight, room.rs spawn_w)
    "spawnOpts",
    "spawnAll",
    "puRotate",
    "puReroll",
    "sling",
    "tether",
    // (Wall jump switched off on a gravity map, walljump.rs)
    "wallJump",
    "place",
    // (rust-gaps-7: the floor's timed tilt, MapDef.tilt, on any map: physics.ts tiltPush, mini4.rs tilt_push)
    "tilt",
    // (Stomp's default, a custom game's only, stomp.rs)
    "stomp",
];
const LOOKS: [&str; 14] = ["source", "wallStyle", "minimap", "chatBubbles", "created", "updated", "floor", "tags", "art", "signs", "classic", "viewZoom", "view", "doors"];
/// the free objects tb-rooms plays on a top-down map, on the ground (traps.rs: the hazards' lasers, spike traps, saws,
/// crushers, platforms and moving floors)
pub(crate) const PLAYED_OBJ: [&str; 6] = ["laser", "trap", "saw", "crusher", "platform", "mfloor"];
/// a map's free objects that are all ones it plays (an object, of a kind in PLAYED_OBJ, its layer none or the ground;
/// item pads of the kinds items.rs plays, a pad with no item being nothing; on a capture the flag or neutral flag map,
/// `free`, the kinds freeobjs.rs plays: signs, gates, fixed blocks, magnets, spikes, bumpers, boosts, orbs, portals,
/// water pools, conveyor strips, black and white holes)
/// (and on those maps, `free`, map balls, red, blue and neutral: spares.rs)
/// (and `mov`, movable blocks and anvils: props, contraptions.rs, on a map whose props it plays)
/// (a multi-layer map's objects may be on any of its layers, `layered`: layers.rs playable checks their kinds; and on
/// it elastic bands, belts.rs, as layers.rs obj_ok takes them)
/// (rust-gaps-1: `free` on the other modes' maps too, free_here, and map balls, spares.rs, only where `balls`: a map ball
/// on another mode's map is a player there to its rules, which keep spares out on a Node room)
/// (rust-pads-1: on a map of one floor Hover and Tilt pads too, items.rs PLAYED_FLAT, and tilt switches, tiltsw.rs, on
/// every mode's map)
fn objects_ok(v: &Value, free: bool, balls: bool, mov: bool, layered: bool, layers: usize) -> bool {
    // (custom-layer-items: a layered map's too, each pad and switch on its layer)
    let item_ok = |o: &Value| (o["kind"].as_str() == Some("item") && o["params"]["it"].as_str().map_or(true, |it| super::items::PLAYED_FLAT.contains(&it))) || o["kind"] == "tilt";
    // (map balls, spares.rs; and elastic bands, belts.rs, rust-gravity-15)
    let ball_ok = |o: &Value| (free && o["kind"] == "band") || (balls && o["kind"] == "ball");
    let mov_ok = |o: &Value| mov && ((o["kind"] == "block" && crate::objects::truthy(&o["params"]["mov"])) || o["kind"] == "anvil");
    // (rust-gaps-8: and free cannons, cannon.rs obj_cannons)
    // (custom-layer-items: free kickers on a layered map too, each a ramp on its layer)
    // (custom-layer-pieces: on a layered map too, each on its layer)
    let piece_ok = |o: &Value| o["kind"].as_str().map_or(false, |k| PIECE_OBJ.contains(&k) || k == "cannon");
    v.as_array().map_or(false, |a| a.iter().all(|o| dropped(o, layers) || ((o["kind"].as_str().map_or(false, |k| PLAYED_OBJ.contains(&k)) || item_ok(o) || (free && crate::freeobjs::played(o)) || ball_ok(o) || mov_ok(o) || piece_ok(o) || (layered && o["kind"] == "band")) && (layered || on_ground(o)))))
}
/// a map whose free objects (freeobjs.rs, elastic bands) play here: capture the flag and neutral flag (freeobjs.rs
/// map_ok), Hangout, and since rust-gaps-1 Eggball, Frisbee, Rally, Infection, Light trails, Knockout and Reach the goal
/// maps, top-down or gravity (the objects work the same in any mode on the Node room, objects.ts; an egg's posts on the
/// free spikes too, egg.rs; a band's push on the egg and the rally ball with their own damping), and a gravity map of a
/// mode grav_free_mode takes (Race too)
fn free_here(def: &Value) -> bool {
    crate::freeobjs::map_ok(def) || super::goal::goal_on(def) || matches!(def["mode"].as_str(), Some("hang" | "egg" | "disc" | "rally" | "infect" | "trails" | "knock")) || grav_free_mode(def) || mini_free(def)
}
/// (rust-minimaps) a mini-game's map: free objects and map balls play on it as on any map (objects.ts; each game leaves
/// the spares out of its players, base.ts playing(): mini.rs mini_playing)
fn mini_free(def: &Value) -> bool {
    MINIMAPS_OPEN && def["mode"].as_str() == Some("mini")
}
/// a map whose map balls play here (spares.rs): every map free objects play on (rust-gaps-3: each mode leaves the spares
/// out of its players as its Node mode does, playing())
fn balls_here(def: &Value) -> bool {
    free_here(def)
}
/// a gravity map of a mode whose games with the free objects freeobjs.rs plays are proven (Infection, Light trails,
/// Eggball, Frisbee, Race, Rally, Knockout, Hangout: the objects work the same in any mode on the Node room, objects.ts)
fn grav_free_mode(def: &Value) -> bool {
    super::gravity::map_gravity(def) > 0.0 && matches!(def["mode"].as_str(), Some("infect" | "trails" | "egg" | "disc" | "race" | "rally" | "knock" | "hang"))
}
/// a side-view gravity map's free objects that are all ones it plays there, on the ground: the hazards' (PLAYED_OBJ,
/// traps.rs; a platform carries the balls on its top, gravmovers.rs), item pads of the kinds items.rs plays, and on a
/// capture the flag or neutral flag map the kinds freeobjs.rs plays (a magnet block's pull a share of gravity and its
/// grip a slick sticky wall's, a fixed block's grip by its material: gravity.rs; water pools swum, gwet.rs) and map
/// balls (spares.rs), and the gravity pieces' (springs, fans, kickers, zones, rails: gpieces.rs); not props or cannons
/// (and on a map whose props it plays, contraptions.rs, movable blocks and anvils)
/// (rust-pads-1: Hover and Tilt pads too, Hover a burst up there, and tilt switches, their push sideways wind on top of
/// gravity: items.rs, tiltsw.rs)
/// (custom-layer-grav-hazards: on a multi-layer gravity map on any of its layers, `layered`, layers.rs playable taking
/// only the hazards' there)
fn grav_objects_ok(v: &Value, free: bool, balls: bool, mov: bool, layers: usize, layered: bool) -> bool {
    let mov_ok = |o: &Value| mov && ((o["kind"] == "block" && crate::objects::truthy(&o["params"]["mov"])) || o["kind"] == "anvil");
    let item_ok = |o: &Value| (o["kind"].as_str() == Some("item") && o["params"]["it"].as_str().map_or(true, |it| super::items::PLAYED_FLAT.contains(&it))) || o["kind"] == "tilt";
    // (and elastic bands, belts.rs, on a gravity map as on a top-down one, props too; map balls only where `balls`)
    let free_ok = |o: &Value| (free && (crate::freeobjs::played(o) || o["kind"] == "band")) || (balls && o["kind"] == "ball");
    // (and the gravity pieces' free objects: springs, fans, kickers, low gravity and flip zones, rails: gpieces.rs)
    // (rust-gaps-8: and free cannons, cannon.rs obj_cannons)
    let piece_ok = |o: &Value| matches!(o["kind"].as_str(), Some("spring" | "fan" | "kicker" | "lowg" | "flip" | "rail" | "cannon"));
    v.as_array().map_or(false, |a| a.iter().all(|o| dropped(o, layers) || ((o["kind"].as_str().map_or(false, |k| PLAYED_OBJ.contains(&k)) || item_ok(o) || free_ok(o) || piece_ok(o) || mov_ok(o)) && (layered || on_ground(o)))))
}
/// an object's layer: none, not a whole number, or the ground (objects.ts cleanObject keeps only whole ones)
fn on_ground(o: &Value) -> bool {
    o["layer"].as_i64().map_or(true, |l| l <= 0)
}
/// (rust-gaps-2) an object on a layer the map doesn't have: objects.ts cleanObject drops it (objects.rs clean_object), so
/// it is nothing
fn dropped(o: &Value, layers: usize) -> bool {
    o["layer"].as_f64().map_or(false, |l| l.fract() == 0.0 && l > layers.min(crate::objects::MAX_LAYERS as usize - 1) as f64)
}
/// the layers a map has above the ground (objects.ts readObjects)
fn n_layers(def: &Value) -> usize {
    def["layers"].as_array().map_or(0, |l| l.len())
}
/// shared/minis/marks.ts MARK_KINDS
const MARK_KINDS: [&str; 15] = ["hill", "ball", "target", "hoop", "core", "coin", "pin", "pad", "serve", "puck", "field", "life", "boost", "boostbig", "goal"];
/// (rust-gaps-2) the gravity pieces' free objects on a top-down map: springs and fans push there (pieces.ts objBefore:
/// springTop and the top-down wind, gpieces.rs), zones and rails are drawn and do nothing
/// (rust-pads-2: and kickers, a one-tile ramp there: ramps.ts kickerSample, air.rs)
const PIECE_OBJ: [&str; 6] = ["spring", "fan", "lowg", "flip", "rail", "kicker"];
/// the powerups tb-rooms plays, in POWERUPS order: every one a flat map gives (room.rs; powers.rs: Shrink, Grow,
/// Feather, Magnet, Repel, Bounce, Brakes, Heavy; moves.rs: Mine, Blink, Swap; cloak.rs: Cloak), not the gravity five
pub(crate) const PLAYED_PU: [&str; 24] = ["grip", "blast", "hunter", "freeze", "invis", "shrink", "grow", "light", "dash", "magnet", "repel", "bouncy", "brake", "oil", "mine", "blink", "swap", "grapple", "shock", "sitter", "slowmo", "heavy", "rocket", "spin"];
/// constants.ts GRAVITY_POWERUPS, OPT_IN_POWERUPS; rules.ts CUSTOM_ONLY_POWERUPS
pub(crate) const GRAVITY_PU: [&str; 5] = ["triple", "walljump", "glide", "pound", "jet"];
const OPT_IN_PU: [&str; 2] = ["swap", "blink"];
const CUSTOM_ONLY_PU: [&str; 2] = ["grapple", "sitter"];

/// a value that sets nothing (an editor's default left in a MapDef)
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

/// can tb-rooms play this MapDef as the TypeScript room would? A capture the flag or neutral flag map on the ground
/// (no layers; a gravity map with only the tiles GRAV_TILES), only the tiles above, and no field that changes play beyond the ones tb-rooms reads
/// (drawn walls, pieces, objects, rules, mini-games, rotating or rerolling orbs, holdWin, its own game settings, ...)
pub fn playable(def: &Value) -> bool {
    matches!(def["mode"].as_str(), Some("ctf") | Some("nf")) && playable_as(def, GRAVITY_OPEN, &["ctf", "nf"], "", &[])
}
/// gravity maps join catalogs and custom games (gravity.rs, the run clock runs.rs, checkpoints cps.rs); false keeps them out
const GRAVITY_OPEN: bool = true;
/// (and for a map of one of `modes`, with the mode's own tiles and MapDef fields beside the ones above)
fn playable_as(def: &Value, gravity_open: bool, modes: &[&str], extra: &str, keys: &[&str]) -> bool {
    let Some(o) = def.as_object() else { return false };
    // (a gravity map: capture the flag or neutral flag only; a gravity map of another mode (the egg, a big ball) isn't
    // ported)
    // (and Infection and Light trails: their rules don't read gravity, gravity.rs moves the balls)
    if super::gravity::map_gravity(def) > 0.0 && (!gravity_open || !matches!(def["mode"].as_str(), Some("ctf") | Some("nf") | Some("infect") | Some("trails") | Some("egg") | Some("disc") | Some("rally") | Some("race") | Some("knock") | Some("hang") | Some("mini"))) {
        return false;
    }
    if !def["mode"].as_str().map_or(false, |m| modes.contains(&m)) || def["id"].as_str().map_or(true, |s| s.is_empty()) {
        return false;
    }
    // (a map script: one it plays as the Node room does, scriptroom.rs)
    let script = |k: &str, v: &Value| k == "script" && super::scriptroom::script_ok(v);
    // (drawn walls, drawn.rs: a movable one, a prop, keeps a map out)
    let drawn = |k: &str, _v: &Value| k == "drawn" && crate::drawn::playable(def);
    // (mode pieces: boost pads, boost.rs; on a capture the flag or neutral flag map also extra life pieces, lives.rs,
    // and the mini-games' pieces, which nothing reads there; a goal is Reach the goal's, mode_playable)
    let flag_map = matches!(def["mode"].as_str(), Some("ctf") | Some("nf"));
    // (rust-gaps-2: every kind on every mode's map: boost pads with Boost on, boost.rs, and extra life pieces with Lives
    // on, lives.rs, read on any map; a goal only on a Reach the goal map, goal.rs; the rest only by their mini-games)
    let mark_ok = |m: &Value| m["k"].as_str().map_or(false, |k| MARK_KINDS.contains(&k));
    let marks = |k: &str, v: &Value| k == "marks" && v.as_array().map_or(false, |a| a.iter().all(mark_ok));
    // (contraptions: crates, movable blocks and glass panes, contraptions.rs map_ok; any other kind keeps a map out)
    // (custom-layer-curling: Curling's bumper posts beside its stones on a layered map too, each post solid on its floor
    // and kicking only what meets it there, as physics.ts kicks read only enabled contacts)
    let curling = def["mode"].as_str() == Some("mini") && def["mini"].as_str() == Some("curling");
    let props = super::contraptions::has_props(def) && super::contraptions::map_ok_with(def, if curling { "O" } else { "" });
    let ct = |k: &str| k == "contraptions" && props;
    // (a multi-layer map's layers: every one using only what layers.rs plays)
    let lay = |k: &str| k == "layers" && super::layers::playable(def);
    // (Jumping: never on a gravity map, air.ts hopOn, so a gravity map's setting changes nothing; on a capture the flag
    // or neutral flag map, jump.rs)
    // (rust-gaps-2: and on every other mode's top-down map, as the Jump rule already plays there: air.rs)
    let grav_jump = |k: &str| k == "jump";
    // (rust-gaps-2: fields only another mode reads: Race's lines on a map of another mode, race.rs; a goal on one that
    // isn't capture the flag or neutral flag, goal.rs goal_on; Sumo on one that isn't Knockout, knock.rs)
    let mode = def["mode"].as_str().unwrap_or("");
    let inert = |k: &str| (k == "race" && mode != "race") || (k == "goal" && !flag_map) || (k == "sumo" && mode != "knock");
    // (rust-gaps-9: an arena with a ceiling, MapDef.shell, on any top-down map: shell.rs, as shell.ts builds it for any
    // map; rust-gaps-10: on a gravity map too, where the arena's height step runs beside the side-view fall)
    let shell = |k: &str| k == "shell";
    // (timed runs of the course kind on a capture the flag or neutral flag map: runs.rs; rust-gaps-10: of the race kind
    // on a Race map, which only World reads when it saves a race's times, runs.ts raceRecordsAllowed)
    let timed = |k: &str, v: &Value| k == "timedRuns" && ((flag_map && v["kind"].as_str() == Some("course")) || (mode == "race" && v["kind"].as_str() == Some("race")));
    // (rally-small: Rally (small ball)'s ball on a Rally map, rally.rs small_ball)
    let rally_ball = |k: &str, v: &Value| k == "rallyBall" && mode == "rally" && v.as_str() == Some("small");
    // (grav-jumps: a gravity map's jump count, 0 to 5 or -1 no limit, gravity.rs map_jumps; pad-instant: boosts, bombs
    // and orbs back at once, pads.rs. Any other value keeps the map out, so a room before them never gets one)
    // (portal-route: MapDef.portalRoute as portalroute.rs map_ok takes it; a layered map's keys are layers.rs's, without it)
    let opts = |k: &str, v: &Value| (k == "jumps" && v.is_i64() && v.as_i64().map_or(false, |n| (-1..=5).contains(&n))) || (k == "padInstant" && *v == Value::Bool(true)) || (k == "portalRoute" && super::portalroute::map_ok(def));
    if o.iter().any(|(k, v)| !opts(k, v) && !grav_jump(k) && !inert(k) && !shell(k) && !timed(k, v) && !rally_ball(k, v) && !KEYS.contains(&k.as_str()) && !LOOKS.contains(&k.as_str()) && !keys.contains(&k.as_str()) && !script(k, v) && !drawn(k, v) && !marks(k, v) && !lay(k) && !ct(k) && !(k == "objects" && super::gravity::map_gravity(def) <= 0.0 && objects_ok(v, free_here(def), balls_here(def), props, super::layers::layered(def), n_layers(def))) && !(k == "objects" && super::gravity::map_gravity(def) > 0.0 && grav_objects_ok(v, free_here(def), balls_here(def), props, n_layers(def), super::layers::layered(def))) && !empty(v)) {
        return false;
    }
    // (a portal pair, one-way trip or link naming another layer: only on a multi-layer map, layers.rs)
    let multi = super::layers::layered(def);
    let layered = |c: &Value| c.as_array().map_or(false, |a| a.get(2).map_or(false, |l| !l.is_null() && l.as_i64() != Some(0)));
    let pairs = |k: &str| def[k].as_array().map_or(false, |l| l.iter().any(|p| p.as_array().map_or(false, |p| p.iter().any(|c| layered(c)))));
    let links = def["links"].as_array().map_or(false, |l| l.iter().any(|x| layered(&x["button"]) || x["targets"].as_array().map_or(false, |t| t.iter().any(|c| layered(c)))));
    if !multi && (pairs("portals") || pairs("oneWay") || links) {
        return false;
    }
    let Some(rows) = def["tiles"].as_array().filter(|r| !r.is_empty()) else { return false };
    // (MapDef.gravity: a number from 0 to 30, map.ts validateMap)
    let gravity_ok = match &def["gravity"] {
        Value::Null | Value::Bool(false) => true,
        g => g.as_f64().map_or(false, |g| (0.0..=30.0).contains(&g)),
    };
    if !gravity_ok {
        return false;
    }
    // (MapDef.gravityStyle: Nimble and Box movement are played, boxy.rs)
    if !matches!(&def["gravityStyle"], Value::Null) && !matches!(def["gravityStyle"].as_str(), Some("nimble") | Some("box")) {
        return false;
    }
    let tiles = if multi { super::layers::LAYER_TILES } else if super::gravity::map_gravity(def) > 0.0 { GRAV_TILES } else { TILES };
    let w = rows[0].as_str().map_or(0, |r| r.chars().count());
    w > 0 && rows.iter().all(|r| r.as_str().map_or(false, |r| r.chars().count() == w && r.chars().all(|c| tiles.contains(c) || extra.contains(c))))
}

/// the other modes tb-rooms plays (each people only), as a custom game's map, on the ground: Eggball and Frisbee (the
/// egg's tile e), Rally (its big ball's tile Q), Infection, Light trails and Race (its lines, `race`, every spawn's
/// radius, `spawnAll`, without weights, and its free objects: fun_map_ok); and a Reach the goal map
/// (custom games only, as on the Node room)
pub fn mode_playable(def: &Value) -> bool {
    // (Reach the goal on a capture the flag or neutral flag map, top-down or gravity, its goals and coins: goal.rs)
    if super::goal::goal_on(def) {
        // (rust-gaps-2: every kind, as on any map: boost pads and extra life pieces play, the rest are the mini-games')
        let mark_ok = |m: &Value| m["k"].as_str().map_or(false, |k| MARK_KINDS.contains(&k)) && m["x"].is_number() && m["y"].is_number() && m.as_object().map_or(false, |o| o.keys().all(|k| matches!(k.as_str(), "k" | "x" | "y" | "w" | "h" | "team")));
        let marks_ok = def["marks"].as_array().map_or(def["marks"].is_null(), |a| a.iter().all(mark_ok));
        return marks_ok && def["goal"].is_object() && playable_as(def, GRAVITY_OPEN, &["ctf", "nf"], "", &["goal", "marks"]);
    }
    match def["mode"].as_str() {
        Some(m @ ("egg" | "disc")) => playable_as(def, GRAVITY_OPEN, &[m], "e", &[]),
        Some(m @ ("infect" | "trails")) => playable_as(def, GRAVITY_OPEN, &[m], "", &[]),
        // (Hangout: its toys are the map's, hang.rs; an arena with a ceiling, shell.rs, and Jump, jump.rs, as the Skate rink's)
        Some("hang") => playable_as(def, GRAVITY_OPEN, &["hang"], "", &["shell", "jump"]),
        // (Rally's big ball: Q, a gravity map's too)
        Some(m @ "rally") => playable_as(def, GRAVITY_OPEN, &[m], "Q", &[]),
        // (Knockout, knock.rs: its maps' Sumo flag)
        Some("knock") => playable_as(def, GRAVITY_OPEN, &["knock"], "", &["sumo"]),
        // (its spawns' weights too since rust-gaps-2: room.rs spawn_w, as on any map)
        Some("race") => {
            def["race"]["lines"].is_array() && fun_map_ok(def) && playable_as(def, GRAVITY_OPEN, &["race"], "", &["race", "spawnAll", "objects"])
        }
        _ => false,
    }
}

/// the mini-games' maps a custom game plays here (shared/minis): a built-in one (its id "mini-..."), of a game tb-rooms
/// plays (mini.rs), with only the MapDef fields and tiles that game's built-in maps have (and the looks); the site's
/// rustCustom.ts keeps the same table (Boostball: Skyvault's arena shell and the Bowl's terrain; Skate rink: both)
const MINI_MAPS: [(&str, &[&str], &str); 37] = [
    ("knockout", &[], " #.1379Obr"),
    ("spleef", &["jump", "traps", "spawnZones"], "#÷"),
    ("potato", &["jump"], "#.1379Obor"),
    ("redlight", &["jump"], "#.17O]biru"),
    ("keepaway", &[], "#.1379bor"),
    ("freeze", &[], "#.1379bor"),
    ("gold", &[], "#.[]bmnr"),
    ("chairs", &[], "#.1379Obrx"),
    ("paint", &["tileTeam"], "#.Obor"),
    ("memory", &["marks", "jump"], "#.Obor"),
    ("hockey", &["marks"], "#.1379[]bior"),
    ("dodge", &["marks"], "#.Obor"),
    ("wisp", &[], "#.1379bor"),
    ("koth", &["marks"], "#.1379Obor"),
    ("joust", &[], "#.1379bor"),
    ("survival", &["jump"], "#.1379Obor"),
    ("simon", &[], "#.1379?Obiru§"),
    ("tilt", &["tilt"], "#*.]br"),
    ("hoops", &["gravity"], "#.135[]beor"),
    ("volley", &["gravity"], "#.13579=bor~"),
    ("sandvolley", &["gravity"], "#.13579=bor~§"),
    ("watervolley", &["gravity"], "#.13579=bor~?"),
    ("heavyweights", &["gravity", "viewZoom"], " #.13br"),
    ("jugg", &[], "#*.@bor"),
    ("gungame", &[], "#.1379bor"),
    ("arrows", &["abilities"], "#.br"),
    ("deatharrows", &["abilities"], "#.br"),
    ("ledgearrows", &["gravity", "abilities"], " #.br"),
    // (Skyvault's arena with a ceiling, the Bowl's terrain: shell.rs, terrain.rs, boostball.rs)
    ("boostball", &["jump", "boost", "shell", "terrain", "marks", "game"], "#.1379[]br"),
    ("skate", &["jump", "boost", "boostInf", "shell", "terrain"], "#.br"),
    ("herd", &["contraptions"], "#.orb[]"),
    ("curling", &["contraptions", "marks"], "#iObr"),
    // (Dungeon: its saws ride tracks, its doors are button walls; people only, peopleonly.rs: dungeon.rs)
    ("dungeon", &["tracks", "objects", "game"], "#*.bdr"),

    ("bowling", &["contraptions"], "#.uirb"),
    // (Boss fight: Stoneback's side-view pit, its platform on a track, gravmovers.rs)
    ("bossfight", &["gravity", "gravityStyle", "tracks", "objects", "game"], "#.Dbd÷r"),
    ("cannons", &["contraptions", "pieceOpts"], "#.rbV[]o"),
    // (Builder run: a gravity map with prize, exit and no-build marks, builder.rs)
    ("builder", &["gravity", "marks"], " #.1379br"),
];
pub fn mini_map_ok(def: &Value) -> bool {
    let Some(game) = def["mini"].as_str() else { return false };
    let Some(&(_, extra, tiles)) = MINI_MAPS.iter().find(|m| m.0 == game) else { return false };
    if def["mode"].as_str() != Some("mini") || !super::mini::plays(game) {
        return false;
    }
    // (rust-minimaps: a user's map of the game too, any id: every tile, free object, mark and map key a map of another
    // mode plays here, beside the game's own row, as the Node room plays any map of a mini-game (shared/minis: the game
    // reads its own pieces, the room every other)
    if MINIMAPS_OPEN && user_mini_ok(def, game, extra, tiles) {
        return true;
    }
    builtin_mini_ok(def, game, extra, tiles)
}
/// (rs-pieces-1) the games whose user maps still keep an arena with a ceiling out: recorded games under one differ
/// (Tilt maze from the first tick, Cannon wars once a cannonball flies)
pub(crate) const SHELL_OUT: [&str; 2] = ["tilt", "cannons"];
/// user mini-game maps play (rust-minimaps); false keeps them out (a built-in map's id only)
const MINIMAPS_OPEN: bool = true;
/// (rust-minimaps) a mini-game's map of any id: playable_as with the game's own tiles and fields beside every map's
/// (free objects, item pads, map balls, marks, the map keys), but
/// - a gravity map only for a gravity game (the ones whose own row has `gravity`); a gravity game's map with its gravity
///   taken off plays (rust-gaps-5);
/// - no map script and no drawn walls (untried with the games); an arena with a ceiling on any game's map but SHELL_OUT's
///   (rs-pieces-1: shell.rs builds it for any map, as shell.ts does);
/// - Boostball and Skate rink, under their arena's ceiling: the map keys, the tiles of MINI_SHELL_TILES, no free objects;
/// - Dungeon, Boss fight and Builder run: only their own row, any id (MINI_OWN_ROW)
fn user_mini_ok(def: &Value, game: &str, extra: &[&str], tiles: &str) -> bool {
    let set = |k: &str| !def[k].is_null() && !empty(&def[k]);
    if super::gravity::map_gravity(def) > 0.0 && !extra.contains(&"gravity") {
        return false;
    }
    // (Boostball and Skate rink, under the arena's ceiling: the map keys and the tiles of MINI_SHELL_TILES beside their own,
    // no free objects)
    if extra.contains(&"shell") {
        // (custom-layer-shell: on a multi-layer map too, the ground's and every layer's tiles those and the stairs;
        // layers.rs playable reads the layers themselves)
        let multi = super::layers::layered(def);
        let tile_ok = |c: char| tiles.contains(c) || MINI_SHELL_TILES.contains(c) || (game == "skate" && SKATE_SHELL_TILES.contains(c)) || (multi && super::layers::STAIR_TILES.contains(c));
        let rows = |v: &Value| v.as_array().map_or(false, |r| r.iter().all(|r| r.as_str().map_or(false, |r| r.chars().all(tile_ok))));
        let rows_ok = rows(&def["tiles"]) && (!multi || def["layers"].as_array().map_or(false, |ls| ls.iter().all(|l| rows(&l["tiles"]))));
        if !rows_ok || def["objects"].as_array().map_or(false, |a| !a.is_empty()) || set("script") || set("drawn") {
            return false;
        }
        return playable_as(def, GRAVITY_OPEN, &["mini"], tiles, &mini_keys(extra));
    }
    if let Some(&(_, kind)) = MINI_OWN_ROW.iter().find(|g| g.0 == game) {
        // (custom-layer-dungeon: on a multi-layer map too, every layer's tiles its own row's and the stairs, its saws on
        // any layer, its foes on their floors and up and down stairs as the Node room's balls with powers (dungeon.rs);
        // layers.rs playable reads the layers themselves)
        if super::layers::layered(def) {
            if !DG_LAYERS.contains(&game) {
                return false;
            }
            let t = format!("{tiles}{}", super::layers::STAIR_TILES);
            let mut ex = extra.to_vec();
            ex.push("layers");
            let rows_ok = def["layers"].as_array().map_or(false, |ls| ls.iter().all(|l| l["tiles"].as_array().map_or(false, |r| r.iter().all(|r| r.as_str().map_or(false, |r| r.chars().all(|c| t.contains(c)))))));
            let objs_ok = def["objects"].as_array().map_or(true, |a| a.iter().all(|o| o["kind"] == kind));
            return objs_ok && rows_ok && super::layers::playable(def) && own_row_ok(def, &ex, &t);
        }
        // (and of free objects only their own maps' kind: Dungeon's saws on tracks, Boss fight's platform)
        let objs_ok = def["objects"].as_array().map_or(true, |a| a.iter().all(|o| o["kind"] == kind && on_ground(o)));
        return objs_ok && own_row_ok(def, extra, tiles);
    }
    // (rs-pieces-1: an arena with a ceiling over any game's map; playable_as takes MapDef.shell, top-down and gravity;
    // not yet Tilt maze, whose tilting floor plays apart under it from the first tick, nor Cannon wars, whose cannonballs
    // do: SHELL_OUT)
    if set("script") || set("drawn") || (set("shell") && SHELL_OUT.contains(&game)) {
        return false;
    }
    playable_as(def, GRAVITY_OPEN, &["mini"], tiles, &mini_keys(extra))
}
/// (rust-minimaps-2) the keys a user's mini-game map may set beyond every map's: the game's own row and "mini", less the
/// ones playable_as checks itself (props through contraptions::map_ok, marks by kind), so a game whose own row names
/// them (Herding, Curling, Bowling, Cannons) doesn't let any prop through: a glass gear on a user's Herding map panicked
/// the room
fn mini_keys<'a>(extra: &[&'a str]) -> Vec<&'a str> {
    let mut keys: Vec<&str> = extra.iter().copied().filter(|k| !MINI_CHECKED.contains(k)).collect();
    keys.push("mini");
    keys
}
const MINI_CHECKED: [&str; 2] = ["contraptions", "marks"];
/// (rust-minimaps) the games whose user maps keep to their own row (MINI_MAPS), any id, and of free objects only their
/// own maps' kind: Dungeon and Boss fight, whose foes are balls every floor piece moves on the Node room
/// (minis/dungeon.ts createBall: fans, springs, belts, holes), here only walls; and Builder run, whose prize and no-build
/// marks no other mode's map has (playable_as refuses them), with no free objects ("none" is no object's kind)
const MINI_OWN_ROW: [(&str, &str); 3] = [("dungeon", "saw"), ("bossfight", "platform"), ("builder", "none")];
/// (custom-layer-dungeon) the games of MINI_OWN_ROW a multi-layer map plays: Dungeon, and Boss fight top-down
/// (custom-layer-bossfight; its side-view pit with layers since custom-layer-grav-boss, layers.rs GRAV_LAYER_MINIS)
const DG_LAYERS: [&str; 2] = ["dungeon", "bossfight"];
/// (rust-minimaps) the tiles a user's map in an arena with a ceiling (Boostball, Skate rink) may add to its game's own:
/// the ones its recordings cover (orbs, black holes, bumpers, belts, boosts, flags, end zones, the egg's); not ramps
/// (under the arena's flight), rally ball tiles (a mars ball meeting balls in 3D), the movers and the rest, untried or
/// apart there, nor free objects (props on the rink's terrain, the movers and the big ball apart)
/// (rs-water: and water, wading the players' balls as on any top-down map, water.rs: custom-water-2)
const MINI_SHELL_TILES: &str = "%GO6oRBY[]e?";
/// (custom-skate-tiles, tsoff-7) and the tiles a Skate rink map under its ceiling plays beside those, each proven on
/// recordings in the rink (tsoff-7 s7-t*: people, seekers and bots, both rooms the same): walls of every kind, hazards and
/// traps, doors, gates, buttons, bombs, boosts, the pieces, sand, pits and the rest; not ramps or the rally ball tile
const SKATE_SHELL_TILES: &str = "$&()*+05=@EPTV_cfgikmntuwz~¡¢£¤¦§¨¬°±÷";
/// the built-in maps' own check (before rust-minimaps the only one): an id "mini-...", the game's own row
fn builtin_mini_ok(def: &Value, game: &str, extra: &[&str], tiles: &str) -> bool {
    if !def["id"].as_str().map_or(false, |id| id.starts_with("mini-")) || !super::mini::plays(game) {
        return false;
    }
    own_row_ok(def, extra, tiles)
}
/// only the MapDef fields and tiles of the game's own row (MINI_MAPS), and the looks
fn own_row_ok(def: &Value, extra: &[&str], tiles: &str) -> bool {
    let Some(o) = def.as_object() else { return false };
    let base = ["id", "name", "author", "mode", "description", "tiles", "mini"];
    if o.iter().any(|(k, v)| !base.contains(&k.as_str()) && !LOOKS.contains(&k.as_str()) && !extra.contains(&k.as_str()) && !empty(v)) {
        return false;
    }
    // (crates: only the ones contraptions.rs plays, mini7.rs; bumper posts kick them as any body, Curling's Sheet)
    if super::contraptions::has_props(def) && !super::contraptions::map_ok_with(def, "O") {
        return false;
    }
    let Some(rows) = def["tiles"].as_array().filter(|r| !r.is_empty()) else { return false };
    let w = rows[0].as_str().map_or(0, |r| r.chars().count());
    w > 0 && rows.iter().all(|r| r.as_str().map_or(false, |r| r.chars().count() == w && r.chars().all(|c| tiles.contains(c))))
}

/// a For fun map tb-rooms can build (a Race map: only the tiles above, and the free objects a map of another mode plays,
/// map balls aside on a top-down one: Ringside and Corkscrew)
/// (custom-layer-race-objects: on a Race map of layers each on any of its layers, as layers.rs obj_ok takes them; before,
/// only on the ground, so such a map was refused)
pub fn fun_map_ok(def: &Value) -> bool {
    if def["mode"].as_str() != Some("race") {
        return true;
    }
    // (free objects: every kind a top-down map plays, on the ground (rust-gaps-1; before it elastic bands and the hazards'
    // only), map balls too since rust-gaps-3; and movable blocks and anvils on a map whose props it plays, contraptions.rs)
    let props = super::contraptions::has_props(def) && super::contraptions::map_ok(def);
    let objs = |ok: &dyn Fn(&Value) -> bool| def["objects"].as_array().map_or(true, |a| ok(&Value::Array(a.clone())));
    // (a gravity race: its own tiles, GRAV_TILES, and bands beside every free object a gravity map plays)
    if super::gravity::map_gravity(def) > 0.0 {
        return objs(&|v| grav_objects_ok(v, true, true, props, n_layers(def), super::layers::layered(def))) && def["tiles"].as_array().map_or(false, |rows| rows.iter().all(|r| r.as_str().map_or(false, |r| r.chars().all(|c| GRAV_TILES.contains(c)))));
    }
    objs(&|v| objects_ok(v, true, true, props, super::layers::layered(def), n_layers(def))) && def["tiles"].as_array().map_or(false, |rows| rows.iter().all(|r| r.as_str().map_or(false, |r| r.chars().all(|c| TILES.contains(c)))))
}

/// rules.ts powerupsFor(undefined, gravity, def.powerups): the map's own pool (mapPowerups.ts cleanMapPowerups) less
/// custom-only and opt-in kinds, and gravity kinds on a map without gravity, in POWERUPS order; none, or nothing left: a
/// public game's default (`dflt`, a top-down map's: on a gravity map with the gravity powerups too)
pub fn pu_kinds(def: &Value, dflt: &Value) -> Value {
    let grav = super::gravity::map_gravity(def) > 0.0;
    let dflt = if grav {
        let has = |k: &str| dflt.as_array().map_or(false, |a| a.iter().any(|x| x.as_str() == Some(k)));
        serde_json::json!(super::POWERUPS.iter().copied().filter(|k| has(k) || GRAVITY_PU.contains(k)).collect::<Vec<&str>>())
    } else {
        dflt.clone()
    };
    let Some(pool) = def["powerups"].as_array() else { return dflt };
    let has = |k: &str| pool.iter().any(|x| x.as_str() == Some(k));
    let out: Vec<&str> = super::POWERUPS.iter().copied().filter(|k| has(k) && (grav || !GRAVITY_PU.contains(k)) && !CUSTOM_ONLY_PU.contains(k) && !OPT_IN_PU.contains(k)).collect();
    if out.is_empty() { dflt } else { serde_json::json!(out) }
}

impl Next {
    /// the powerups a public game gives on a map without its own pool: the base catalog's (any built-in map without
    /// `powerups`), else the base's
    fn default_pu(&self) -> Value {
        let mut ids: Vec<&String> = self.catalog.keys().filter(|id| !self.published.contains(id) && !self.mode_added.contains(id)).collect();
        ids.sort();
        ids.into_iter().map(|id| &self.catalog[id]).find(|e| e.map.get("powerups").map_or(true, |p| p.is_null())).map_or_else(|| self.base["puKinds"].clone(), |e| e.pu_kinds.clone())
    }
    /// a MapDef into the catalog, when this room can play it and all its powerups
    fn admit(&mut self, id: &str, def: &Value) -> bool {
        // (room.ts publicOk: never a map public games don't play, ballRules.ts customOnlyMap)
        if !playable(def) || super::ballrules::custom_only_map(def) {
            return false;
        }
        // (crates and movable blocks: a public game has bots (stand-ins and a Bots on vote, on the bot brain), and the
        // brain's copy of a room has no live props for a flag game's bots: contraptions.rs)
        if super::contraptions::has_props(def) {
            return false;
        }
        // (a published map over any map limit is never picked for a public game, maplimits.rs; one over a hard limit
        // is never even read; big-maps: the limits a room held before it, V1, so a map only the raised limits take
        // plays in custom games, not public ones)
        if !self.originals.iter().any(|o| o.0 == id) && !self.catalog.contains_key(id) && crate::maplimits::map_limit_problem_with(def, &crate::maplimits::V1).is_some() {
            return false;
        }
        let pu = pu_kinds(def, &self.default_pu());
        // (and the gravity powerups on a gravity map, gravity.rs)
        let grav = super::gravity::map_gravity(def) > 0.0;
        // (a multi-layer map's: those layers.rs plays)
        if !pu.as_array().map_or(false, |a| a.iter().all(|k| k.as_str().map_or(false, |k| (PLAYED_PU.contains(&k) || (grav && GRAVITY_PU.contains(&k))) && super::layers::pu_ok(def, k)))) {
            return false;
        }
        let mut map = def.clone();
        map["id"] = Value::String(id.to_string());
        let mode = def["mode"].as_str().unwrap_or("ctf").to_string();
        self.catalog.insert(id.to_string(), MapEntry { map: std::rc::Rc::new(map), pu_kinds: pu, mode });
        true
    }
    pub fn take_maps(&mut self, saved: &Value) {
        // (maps.ts setBuiltinOverrides: the edit with the built-in's id, maker, source and painted floor; an edit taken
        // away puts the built-in back)
        let edits = saved["overrides"].as_object().cloned().unwrap_or_default();
        let mut ids: Vec<String> = self.catalog.keys().filter(|id| !self.published.contains(id)).cloned().collect();
        ids.sort();
        for id in ids {
            let had = self.originals.iter().position(|o| o.0 == id);
            match edits.get(&id) {
                Some(edit) => {
                    let orig = had.map_or_else(|| self.catalog[&id].map.clone(), |k| self.originals[k].1.map.clone());
                    let mut next = edit.clone();
                    if !next.is_object() {
                        continue;
                    }
                    for k in ["author", "source", "floor"] {
                        match orig.get(k).filter(|v| !v.is_null()) {
                            Some(v) => next[k] = v.clone(),
                            None => {
                                next.as_object_mut().unwrap().shift_remove(k);
                            }
                        }
                    }
                    let keep = MapEntry { map: self.catalog[&id].map.clone(), pu_kinds: self.catalog[&id].pu_kinds.clone(), mode: self.catalog[&id].mode.clone() };
                    // (one tb-rooms can't play leaves the built-in as it was)
                    if self.admit(&id, &next) && had.is_none() {
                        self.originals.push((id.clone(), keep));
                    }
                }
                None => {
                    if let Some(k) = had {
                        let (id, e) = self.originals.remove(k);
                        self.catalog.insert(id, e);
                    }
                }
            }
        }
        if let Some(m) = saved["mapdefs"].as_object() {
            let mut ids: Vec<&String> = m.keys().collect();
            ids.sort();
            for id in ids {
                if !self.catalog.contains_key(id) && self.admit(id, &m[id]) {
                    self.published.push(id.clone());
                }
            }
        }
    }
    /// publicRoom.ts testsOf: the maps under test in the line's saved lists, in order
    pub(crate) fn tests_of(&self, saved: &Value) -> Vec<String> {
        self.rotations.iter().flat_map(|(k, _)| saved["tests"][k].as_array().cloned().unwrap_or_default()).filter_map(|x| x.as_str().map(String::from)).collect()
    }
}

/// every map id World's saved rotation names for the line (lists and tests of `keys`) that isn't one of `known`: the
/// ones to ask `mapdefs` for
pub fn wanted(saved: &Value, keys: &[&str], known: &dyn Fn(&str) -> bool) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for part in ["rotation", "tests"] {
        for k in keys {
            for id in saved[part][*k].as_array().cloned().unwrap_or_default() {
                if let Some(id) = id.as_str().filter(|id| !known(id)) {
                    if !out.iter().any(|x| x == id) {
                        out.push(id.to_string());
                    }
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn what_plays() {
        let ok = json!({ "id": "m_1", "name": "A", "author": "x", "mode": "ctf", "tiles": ["#####", "#rRQ#", "#bB.#", "#####"], "shapes": [], "gravity": false, "wallStyle": "neon" });
        assert!(playable(&ok));
        for bad in [json!({ "mode": "egg" }), json!({ "gravity": true }), json!({ "tiles": ["#####", "#r`R#", "#####"] }), json!({ "layers": [{}] }), json!({ "portals": [[[1, 1], [2, 2, 1]]] }), json!({ "oneWay": [[[1, 1, 1], [2, 2]]] }), json!({ "links": [{ "button": [1, 1], "targets": [[3, 1, 2]] }] })] {
            let mut d = ok.clone();
            for (k, v) in bad.as_object().unwrap() {
                d[k] = v.clone();
            }
            assert!(!playable(&d), "{bad}");
        }
        let mut ground = ok.clone();
        ground["portals"] = json!([[[1, 1, 0], [2, 2]]]);
        ground["links"] = json!([{ "button": [1, 1], "targets": [[3, 1, 0]] }]);
        assert!(playable(&ground));
        // (wall materials: the four tiles, MapDef.wallMat, bouncy and a sticky tile's strength)
        let mut mats = ok.clone();
        mats["tiles"] = json!(["#####", "#=~R#", "#&$B#", "#####"]);
        mats["wallMat"] = json!({ "0,0": "metal", "4,0": "bouncy" });
        mats["bouncy"] = json!(1.8);
        mats["pieceOpts"] = json!({ "1,2": { "k": 1.3 } });
        assert!(playable(&mats));
        // (looks only, low and button walls, a custom game's collisions and tagging; the last two never public: admit)
        let mut more = ok.clone();
        more["tiles"] = json!(["#####", "#_dR#", "#DxB#", "#####"]);
        for (k, v) in [("tags", json!(["fun"])), ("art", json!({ "layers": [] })), ("signs", json!({ "1,1": "Hi" })), ("floor", json!("field")), ("classic", json!(true)), ("collisions", json!("team")), ("tagging", json!(false))] {
            more[k] = v;
        }
        assert!(playable(&more));
        assert!(super::super::ballrules::custom_only_map(&more));
        let dflt = json!(["grip", "blast", "hunter"]);
        assert_eq!(pu_kinds(&ok, &dflt), dflt);
        assert_eq!(pu_kinds(&json!({ "powerups": ["shock", "grip", "triple", "sitter", "swap"] }), &dflt), json!(["grip", "shock"]));
        assert_eq!(pu_kinds(&json!({ "powerups": ["sitter"] }), &dflt), dflt);
        // (a side-view gravity map: its own tiles, the gravity powerups in its pool and default)
        let mut grav = ok.clone();
        grav["gravity"] = json!(11);
        grav["tiles"] = json!(["#####", "#&R%#", "#$B*#", "#####"]);
        assert!(playable(&grav));
        let mut g = grav.clone();
        g["gravityStyle"] = json!("nimble");
        g["checkpointPick"] = json!(true);
        g["tiles"][1] = json!("#cR5#");
        assert!(playable(&g));
        g["gravityStyle"] = json!("box");
        assert!(playable(&g));
        g["gravityStyle"] = json!("other");
        assert!(!playable(&g));
        // (rust-gravity-4: the neutral flag, cushion walls, gates and button walls play)
        // (rust-gravity-5: rails, kickers, bumpers, magnet walls and loops)
        // (rust-gravity-8: portals, conveyors, holes, ramps and the hazards)
        for t in ["#rRY#", "#r~R#", "#rxR#", "#rgR#", "#rdR#", "#r/R#", "#r,R#", "#rOR#", "#r+R#", "#rqR#", "#rsR#", "#rpR#", "#r6R#", "#rGR#", "#r>R#", "#r¦R#", "#r¬R#", "#rzR#", "#r¡R#", "#rER#", "#rCR#", "#rtR#", "#rTR#", "#r-R#", "#rPR#"] {
            let mut g = grav.clone();
            g["tiles"][1] = json!(t);
            assert!(playable_as(&g, true, &["ctf", "nf"], "", &[]), "{t}");
        }
        // (water and sand on a gravity map: gwet.rs)
        let mut g = grav.clone();
        g["tiles"][1] = json!("#?R§#");
        assert!(playable(&g));
        g["tiles"][1] = json!("#VR?#");
        assert!(playable(&g));
        // (rust-gaps-2: the egg's tile and Rally's ball, features only there, and stairs on a map of one floor)
        for t in ["#rRQ#", "#reR#", "#r}R#", "#r¸R#"] {
            let mut g = grav.clone();
            g["tiles"][1] = json!(t);
            assert!(playable_as(&g, true, &["ctf", "nf"], "", &[]), "{t}");
        }
        // (the hazards' free objects on the ground; any other kind, or one on a layer, keeps a gravity map out for now)
        let mut g = grav.clone();
        g["objects"] = json!([{ "id": "p", "kind": "platform", "x": 2, "y": 2, "angle": 0 }, { "id": "s", "kind": "saw", "x": 2, "y": 2, "angle": 0 }]);
        assert!(playable(&g));
        g["objects"] = json!([{ "id": "p", "kind": "platform", "x": 2, "y": 2, "angle": 0, "layer": 1 }]);
        assert!(playable(&g));
        // (rust-gravity-9: the free objects freeobjs.rs plays, item pads and map balls; not props or the gravity pieces')
        g["objects"] = json!([{ "id": "b", "kind": "bumper", "x": 2, "y": 2, "angle": 0 }, { "id": "m", "kind": "magnet", "x": 2, "y": 2, "angle": 0 }, { "id": "w", "kind": "water", "x": 2, "y": 2, "angle": 0 }, { "id": "i", "kind": "item", "x": 2, "y": 2, "angle": 0, "params": { "it": "dash" } }, { "id": "o", "kind": "ball", "x": 2, "y": 2, "angle": 0 }]);
        assert!(playable(&g));
        // (free cannons play since rust-gaps-8; tilt switches and Hover and Tilt pads since rust-pads-1)
        g["objects"] = json!([{ "id": "x", "kind": "tilt", "x": 2, "y": 2, "angle": 0 }, { "id": "h", "kind": "item", "x": 2, "y": 2, "angle": 0, "params": { "it": "hover" } }, { "id": "t", "kind": "item", "x": 2, "y": 2, "angle": 0, "params": { "it": "tilt" } }]);
        assert!(playable(&g));
        g["objects"] = json!([{ "id": "x", "kind": "cannon", "x": 2, "y": 2, "angle": 0 }]);
        assert!(playable(&g));
        // (rust-gaps-2: an object on a layer the map doesn't have is dropped, objects.ts cleanObject)
        g["objects"] = json!([{ "id": "x", "kind": "cannon", "x": 2, "y": 2, "angle": 0, "layer": 2 }]);
        assert!(playable(&g));
        // (rust-gravity-11: props, contraptions.rs: movable blocks and anvils)
        g["objects"] = json!([{ "id": "x", "kind": "block", "x": 2, "y": 2, "angle": 0, "params": { "mov": 1 } }, { "id": "a", "kind": "anvil", "x": 2, "y": 2, "angle": 0 }]);
        assert!(playable(&g));
        let mut g = grav.clone();
        g["gravity"] = json!(31);
        assert!(!playable_as(&g, true, &["ctf", "nf"], "", &[]));
        assert_eq!(pu_kinds(&grav, &json!(["grip", "blast", "slowmo"])), json!(["grip", "blast", "triple", "walljump", "glide", "pound", "jet", "slowmo"]));
        assert_eq!(pu_kinds(&json!({ "gravity": 10, "powerups": ["jet", "grip", "sitter"] }), &dflt), json!(["grip", "jet"]));
        // (rust-gravity-11: a gravity race with gravity tiles and free objects; another mode's free objects on gravity)
        let race = json!({ "id": "r_1", "name": "R", "mode": "race", "gravity": 11, "race": { "lines": [] }, "tiles": ["#####", "#r5c#", "#####"], "objects": [{ "id": "s", "kind": "sign", "x": 2, "y": 1.5, "angle": 0 }, { "id": "f", "kind": "spring", "x": 2, "y": 1.5, "angle": 0 }, { "id": "b", "kind": "band", "x": 2, "y": 1.5, "angle": 0 }] });
        assert!(mode_playable(&race));
        // (top-down too since rust-gaps-2: a free spring pushes there)
        let mut flat = race.clone();
        flat["gravity"] = json!(0);
        assert!(mode_playable(&flat));
        let inf = json!({ "id": "i_1", "name": "I", "mode": "infect", "gravity": 11, "tiles": ["#####", "#rb5#", "#####"], "objects": [{ "id": "s", "kind": "magnet", "x": 2, "y": 1.5, "angle": 0 }] });
        assert!(mode_playable(&inf));
        // (Rally and Knockout too, rust-gravity-12; on a top-down map too since rust-gaps-1, map balls aside)
        let mut ral = inf.clone();
        ral["mode"] = json!("rally");
        ral["tiles"] = json!(["#####", "#rbQ#", "#####"]);
        assert!(mode_playable(&ral));
        ral["gravity"] = json!(0);
        assert!(mode_playable(&ral));
        for m in ["egg", "disc", "infect", "trails", "knock"] {
            let mut d = ral.clone();
            d["mode"] = json!(m);
            d["tiles"] = json!(["#####", "#rbe#", "#####"]);
            d["objects"] = json!([{ "id": "s", "kind": "sign", "x": 2, "y": 1.5, "angle": 0 }, { "id": "b", "kind": "band", "x": 2, "y": 1.5, "angle": 0 }, { "id": "g", "kind": "gate", "x": 2, "y": 1.5, "angle": 0 }]);
            assert!(mode_playable(&d), "{m}");
            // (map balls too since rust-gaps-3)
            d["objects"] = json!([{ "id": "o", "kind": "ball", "x": 2, "y": 1.5 }]);
            assert!(mode_playable(&d), "{m}");
        }
        // (Reach the goal maps, top-down and gravity: the same, map balls aside)
        let mut goal = json!({ "id": "g_1", "name": "G", "mode": "ctf", "goal": { "style": 0 }, "marks": [{ "k": "goal", "x": 2, "y": 1 }], "tiles": ["#####", "#r..#", "#####"], "objects": [{ "id": "w", "kind": "water", "x": 2, "y": 1.5, "angle": 0 }, { "id": "m", "kind": "magnet", "x": 2, "y": 1.5, "angle": 0 }] });
        assert!(mode_playable(&goal));
        goal["gravity"] = json!(11);
        assert!(mode_playable(&goal));
        goal["objects"] = json!([{ "id": "o", "kind": "ball", "x": 2, "y": 1.5 }]);
        assert!(mode_playable(&goal));
        // (a top-down race: every free kind, item pads and props too, map balls aside)
        let mut race = race.clone();
        race["gravity"] = json!(0);
        race["tiles"] = json!(["#####", "#r..#", "#####"]);
        race["objects"] = json!([{ "id": "s", "kind": "sign", "x": 2, "y": 1.5, "angle": 0 }, { "id": "i", "kind": "item", "x": 2, "y": 1.5, "angle": 0, "params": { "it": "dash" } }, { "id": "a", "kind": "anvil", "x": 2, "y": 1.5, "angle": 0 }]);
        assert!(mode_playable(&race));
        race["objects"] = json!([{ "id": "o", "kind": "ball", "x": 2, "y": 1.5 }]);
        assert!(mode_playable(&race));
        // (rust-gaps-2: Jump, marks of every kind, fields another mode reads, the top-down springs, fans, zones and rails;
        // rust-pads-2: a top-down kicker too, a ramp there)
        let mut egg = json!({ "id": "e_1", "name": "E", "mode": "egg", "tiles": ["######", "#r.eb#", "######"], "jump": true, "race": { "lines": [] }, "goal": {}, "sumo": true, "marks": [{ "k": "life", "x": 2, "y": 1 }, { "k": "hill", "x": 2, "y": 1 }, { "k": "goal", "x": 2, "y": 1 }] });
        assert!(mode_playable(&egg));
        egg["objects"] = json!([{ "id": "s", "kind": "spring", "x": 2, "y": 1.5, "angle": 0 }, { "id": "f", "kind": "fan", "x": 2, "y": 1.5, "angle": 0 }, { "id": "z", "kind": "flip", "x": 2, "y": 1.5, "angle": 0 }, { "id": "r", "kind": "rail", "x": 2, "y": 1.5, "angle": 0 }]);
        assert!(mode_playable(&egg));
        egg["objects"] = json!([{ "id": "k", "kind": "kicker", "x": 2, "y": 1.5, "angle": 0 }]);
        assert!(mode_playable(&egg));
        // (and on a multi-layer map since custom-layer-items)
        assert!(objects_ok(&json!([{ "id": "k", "kind": "kicker", "x": 2, "y": 1.5 }]), true, true, false, true, 1));
        let mut gm = goal.clone();
        gm["objects"] = json!([]);
        gm["marks"] = json!([{ "k": "goal", "x": 2, "y": 1 }, { "k": "life", "x": 2, "y": 1 }, { "k": "boost", "x": 2, "y": 1 }, { "k": "target", "x": 2, "y": 1, "team": 1 }]);
        assert!(mode_playable(&gm));
        let mut rw = race.clone();
        rw["objects"] = json!([]);
        rw["spawnAll"] = json!({ "r": 2, "w": 3 });
        assert!(mode_playable(&rw));
        // (rust-gaps-6: a player's home, MapDef.place, on any map)
        let mut home = ok.clone();
        home["place"] = json!({ "w": 2, "h": 2, "items": [], "pets": [{ "key": "cat" }] });
        assert!(playable(&home));
        // (rust-gaps-7: the floor's timed tilt on any map)
        home["tilt"] = json!({ "every": 6 });
        assert!(playable(&home));
        // (rust-gaps-9: an arena with a ceiling on any top-down map)
        home["shell"] = json!({ "x0": 1, "y0": 1, "x1": 4, "y1": 3, "r": 1, "h": 12 });
        assert!(playable(&home));
        // (rust-pads-1: Hover and Tilt pads and tilt switches on a map of one floor, any mode; on a multi-layer map too
        // since custom-layer-items, layers.rs tests)
        let pads = json!([{ "id": "x", "kind": "tilt", "x": 2, "y": 1.5, "angle": 90, "params": { "way": "roll" } }, { "id": "h", "kind": "item", "x": 2, "y": 1.5, "angle": 0, "params": { "it": "hover" } }, { "id": "t", "kind": "item", "x": 2, "y": 1.5, "angle": 0, "params": { "it": "tilt" } }]);
        let mut tp = ok.clone();
        tp["objects"] = pads.clone();
        assert!(playable(&tp));
        let mut te = egg.clone();
        te["objects"] = pads.clone();
        assert!(mode_playable(&te));
        let mut tr = race.clone();
        tr["objects"] = pads;
        assert!(mode_playable(&tr));
        assert!(objects_ok(&json!([{ "id": "i", "kind": "item", "x": 2, "y": 1.5, "params": { "it": "dash" } }]), true, true, false, true, 1));
        // (custom-layer-items: Hover and Tilt pads, tilt switches and free kickers on a layered map too)
        assert!(objects_ok(&json!([{ "id": "h", "kind": "item", "x": 2, "y": 1.5, "params": { "it": "hover" } }]), true, true, false, true, 1));
        assert!(objects_ok(&json!([{ "id": "x", "kind": "tilt", "x": 2, "y": 1.5 }]), true, true, false, true, 1));
        assert!(objects_ok(&json!([{ "id": "k", "kind": "kicker", "x": 2, "y": 1.5 }]), true, true, false, true, 1));
        // (and springs, fans, zones, rails and cannons there too since custom-layer-pieces)
        assert!(objects_ok(&json!([{ "id": "s", "kind": "spring", "x": 2, "y": 1.5 }, { "id": "f", "kind": "fan", "x": 2, "y": 1.5 }, { "id": "z", "kind": "lowg", "x": 2, "y": 1.5 }, { "id": "c", "kind": "cannon", "x": 2, "y": 1.5 }]), true, true, false, true, 1));
        assert!(!objects_ok(&json!([{ "id": "s", "kind": "nosuch", "x": 2, "y": 1.5 }]), true, true, false, true, 1));
        let saved = json!({ "rotation": { "ctf": ["a", "m_1"], "nf": ["m_2"] }, "tests": { "ctf": ["m_3", "m_1"] } });
        assert_eq!(wanted(&saved, &["ctf", "nf"], &|id| id == "a"), vec!["m_1", "m_2", "m_3"]);
    }

    /// (rust-minimaps) users' maps of the mini-games: any id, every tile, free object, item pad, mark and map key a map of
    /// another mode plays; the refusals: another game's gravity, a script, drawn walls, a ceiling not the game's own,
    /// Dungeon's and Boss fight's foes on floor pieces, ramps, rally balls and props in an arena with a ceiling
    #[test]
    fn a_best_view_is_a_look() {
        // (map-view: MapDef.view, the page's camera; a top-down map, a mini-game's own map and a layered one take it)
        let ctf = json!({ "id": "m_1", "name": "A", "author": "x", "mode": "ctf", "tiles": ["#####", "#rRQ#", "#bB.#", "#####"], "shapes": [], "gravity": false, "view": "chase" });
        assert!(playable(&ctf));
        let mut layered = ctf.clone();
        layered["layers"] = json!([{ "kind": "floor", "tiles": ["#####", "#...#", "#####"] }]);
        assert!(super::super::layers::playable(&layered), "a layered map with a view");
        let mut other = ctf.clone();
        other["viewWhat"] = json!("chase");
        assert!(!playable(&other), "an unknown field still refuses the map");
    }
    #[test]
    fn user_minis() {
        let read = |n: &str| -> Value { serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/umini-{n}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap() };
        for n in ["keepaway-tiles", "hockey-objs", "volley-keys", "heavyweights-tiles", "dodge-tiles", "dungeon-own", "paint-flags", "skate-keys", "boostball-flgs", "bowling-objn", "simon-tiles", "hoops-objn"] {
            let d = read(n);
            assert!(!d["id"].as_str().unwrap().starts_with("mini-"), "{n}");
            assert!(mini_map_ok(&d), "{n}");
        }
        let key = read("keepaway-tiles");
        let with = |d: &Value, k: &str, v: Value| {
            let mut d = d.clone();
            d[k] = v;
            d
        };
        // (a top-down game on a gravity map; a map script; drawn walls: untried, out)
        assert!(!mini_map_ok(&with(&key, "gravity", json!(11))));
        assert!(!mini_map_ok(&with(&key, "script", json!({ "on": [] }))));
        assert!(!mini_map_ok(&with(&key, "drawn", json!([{ "pts": [[1, 1], [2, 2]] }]))));
        // (an arena with a ceiling over any game's map, a gravity game's too: rs-pieces-1)
        let shell = json!({ "x0": 1, "y0": 1, "x1": 30, "y1": 20, "r": 5, "h": 12, "lo": 4, "hi": 4 });
        assert!(mini_map_ok(&with(&key, "shell", shell.clone())));
        assert!(mini_map_ok(&with(&read("volley-keys"), "shell", shell.clone())));
        // (Tilt maze and Cannon wars not yet: SHELL_OUT)
        let mut tilt = key.clone();
        tilt["mini"] = json!("tilt");
        assert!(!mini_map_ok(&with(&tilt, "shell", shell.clone())));
        // (Dungeon keeps to its own row: no ceiling but its own, which it has none of)
        assert!(!mini_map_ok(&with(&read("dungeon-own"), "shell", shell)));
        // (a gravity game keeps its gravity, or has it taken off)
        let vol = read("volley-keys");
        assert!(mini_map_ok(&with(&vol, "gravity", json!(0))));
        // (Builder run: a user's map with its prize and no-build marks plays, any id; no free objects)
        let bd = json!({ "name": "Lane", "author": "x", "mode": "mini", "mini": "builder", "gravity": 11, "tiles": ["#######", "#br...#", "#######"],
            "marks": [{ "k": "goal", "x": 1.5, "y": 1, "w": 1, "h": 1 }, { "k": "prize", "x": 4.5, "y": 1.5 }, { "k": "nobuild", "x": 3, "y": 1, "w": 1, "h": 1 }] });
        assert!(mini_map_ok(&bd));
        assert!(!mini_map_ok(&with(&bd, "objects", json!([{ "id": "f", "kind": "spring", "x": 2.5, "y": 1.5 }]))));
        // (Dungeon: its own row only, free objects only its saws)
        let dg = read("dungeon-own");
        assert!(!mini_map_ok(&with(&dg, "objects", json!([{ "id": "f", "kind": "fan", "x": 5.5, "y": 5.5, "angle": 0 }]))));
        assert!(mini_map_ok(&with(&dg, "objects", json!([{ "id": "s", "kind": "saw", "x": 5.5, "y": 5.5, "angle": 0 }]))));
        let mut fan = dg.clone();
        let row = fan["tiles"][30].as_str().unwrap().replacen('.', "0", 1);
        fan["tiles"][30] = json!(row);
        assert!(!mini_map_ok(&fan));
        // (Skate rink: the keys and the tiles of MINI_SHELL_TILES and SKATE_SHELL_TILES beside its own (custom-skate-tiles),
        // no ramp, rally ball tile or free object)
        let sk = read("skate-tils");
        assert!(mini_map_ok(&sk));
        let sk = read("skate-keys");
        assert!(mini_map_ok(&sk));
        for c in [">", "Q"] {
            let mut d = sk.clone();
            let row = d["tiles"][20].as_str().unwrap().replacen('.', c, 1);
            d["tiles"][20] = json!(row);
            assert!(!mini_map_ok(&d), "{c}");
        }
        assert!(!mini_map_ok(&with(&sk, "objects", json!([{ "id": "a", "kind": "sign", "x": 20.5, "y": 20.5, "angle": 0 }]))));
        // (rust-minimaps-2: a game whose own row names contraptions or marks still has them checked: props this room
        // plays only, a glass gear keeps the map out, built-in id or not; a spinner wired to "constructor" plays since
        // rs-layers4, its motor still, ctread.rs)
        for (game, tiles) in [("herd", "#.orb[]"), ("curling", "#iObr"), ("bowling", "#.uirb"), ("cannons", "#.rbV[]o")] {
            let rows: Vec<String> = vec!["########".into(), "#r....b#".into(), "#......#".into(), format!("#{}#", &tiles.chars().filter(|c| *c != '#').collect::<String>().chars().chain(std::iter::repeat('.')).take(6).collect::<String>()), "########".into()];
            let d = json!({ "id": "u-props", "mode": "mini", "mini": game, "tiles": rows, "contraptions": [{ "id": "c", "kind": "crate", "x": 3.5, "y": 2.5 }] });
            assert!(mini_map_ok(&d), "{game}");
            let mut sp = d.clone();
            sp["contraptions"].as_array_mut().unwrap().push(json!({ "kind": "spinner", "x": 2.5, "y": 2.5, "wire": [1, 1], "act": "constructor" }));
            assert!(mini_map_ok(&sp), "{game} spinner");
            for bad in [json!({ "kind": "glass", "x": 3, "y": 2, "body": { "k": "gear", "r": 1, "n": 8 } })] {
                let mut b = d.clone();
                b["contraptions"].as_array_mut().unwrap().push(bad.clone());
                assert!(!mini_map_ok(&b), "{game} {bad}");
                b["id"] = json!("mini-pasture");
                assert!(!mini_map_ok(&b), "{game} {bad} built-in id");
            }
            assert!(!mini_map_ok(&with(&d, "marks", json!([{ "k": "nosuchmark", "x": 2.5, "y": 2.5 }]))), "{game}");
        }
        // (a game tb-rooms doesn't play, or a map that isn't a mini-game's)
        assert!(!mini_map_ok(&with(&key, "mini", json!("nosuchgame"))));
        assert!(!mini_map_ok(&with(&key, "mode", json!("ctf"))));
    }
    /// (custom-layer-race-objects) a Race map of layers takes its free objects on any of its layers, as layers.rs obj_ok
    /// does: bands, the freeobjs kinds, map balls, hazards, item pads, tilt switches, kickers, the pieces, cannons and
    /// props, top-down and side view; before, fun_map_ok took them on the ground only and the map was refused
    #[test]
    fn layered_race_objects_open() {
        for text in [include_str!("../maps/lrace-band.json"), include_str!("../maps/lrace-free.json"), include_str!("../maps/lrace-haz.json"), include_str!("../maps/lrace-pieces.json"), include_str!("../maps/lgrav-race-free.json")] {
            let m: Value = serde_json::from_str(text).unwrap();
            assert!(fun_map_ok(&m) && mode_playable(&m), "{}", m["id"]);
            assert_eq!(crate::room::custom::map_problem(&m), None, "{}", m["id"]);
        }
        // (props on a side-view map of layers: people only here, custom-lgrav-bots seats them; bots off it opens)
        let mut g: Value = serde_json::from_str(include_str!("../maps/lgrav-race-pieces.json")).unwrap();
        assert!(fun_map_ok(&g) && mode_playable(&g));
        g["game"] = json!({ "bots": false });
        assert_eq!(crate::room::custom::map_problem(&g), None);
        // (one floor: an object with a layer is still one the map lacks, dropped, as before)
        let mut one: Value = serde_json::from_str(include_str!("../maps/race-loop.json")).unwrap();
        one["objects"] = json!([{ "id": "b", "kind": "band", "x": 5, "y": 5, "angle": 0, "w": 2, "layer": 1 }]);
        assert!(fun_map_ok(&one));
        // (a layer past the map's: dropped too)
        let mut two: Value = serde_json::from_str(include_str!("../maps/lrace-loop.json")).unwrap();
        two["objects"] = json!([{ "id": "b", "kind": "band", "x": 5, "y": 5, "angle": 0, "w": 2, "layer": 2 }, { "id": "c", "kind": "band", "x": 8, "y": 11, "angle": 0, "w": 2, "layer": 1 }]);
        assert!(fun_map_ok(&two) && mode_playable(&two));
    }
}
