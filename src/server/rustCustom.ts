/* Custom games on Rust rooms (rustRooms.ts kind "custom"): which codes World may place on a tb-rooms process. The Rust
   room opens a custom game from World's config/<code> and closes a join with 1013 "map <why>" before any message when
   it can't play the map (server-rs custom.rs map_problem), so the page plays the game on Backup. World asks the same
   question first, so a code it places on Rust is one the Rust room takes, and the 1013 is only a safety net.

   Two gates, both pure:
   - the map (rustCustomMapWhy): a mirror of custom.rs map_problem, with rotations.rs playable() and its constants
     (TILES, KEYS, LOOKS, PLAYED_PU, GRAVITY_PU), room.rs POWERUPS and custom.rs custom_pu_kinds; the map limits are
     shared/mapLimits.ts mapLimitProblem itself (maplimits.rs mirrors it, checked by `tb-rooms maplimits`). Kept in step
     by scripts/rust-custom-gate-test.ts: it reads those constants and reasons out of the Rust source, compares them
     with these, and runs this gate built from either set over every built-in map and a set of published-map shapes.
     A change on either side without the other fails that test. When the room side changes map_problem (a new mode, K2
     dropping "map rules"), change RUST_MAP here and the test's expectations with it.
   - the setup (rustCustomNeeds): what the code is (a plain custom game, a group's, a cup match, a scrim) and the
     settings it brings, against RUST_CUSTOM_PLAYS, the one table each room-side stage widens: the /healthz feats a
     process must name to host it, or why no build can.
   Plain code, so the tests run it in Node. */
import { POWERUPS } from '../shared/constants';
import { V1, mapLimitProblem, portalsOver } from '../shared/mapLimits';
import { cleanRules, RULE_DEFS } from '../shared/rules';
import { compileScript } from '../shared/mapScript';
import { abilityCfg } from '../shared/abilitySets';
import { movablesOf } from '../shared/movable';
import { cleanCad } from '../shared/cad';
import { HANG_PICKS } from '../shared/hangMaps';
import { clearKindOf } from '../shared/mapPin';
import { sandboxRules } from '../shared/sandbox';
import { modeCollide } from '../shared/ballRules';

/* the Rust room's constants, as server-rs has them (the test compares each with the Rust source) */
interface RustMapConsts {
  /* rotations.rs TILES: the tiles tb-rooms plays; GRAV_TILES: the ones on a side-view gravity map */
  tiles: string;
  gravTiles: string;
  /* rotations.rs GRAVITY_OPEN: gravity maps join custom games (false: never) */
  gravityOpen: boolean;
  /* rotations.rs KEYS and LOOKS: the MapDef fields it reads, and the ones that change nothing in play */
  keys: readonly string[];
  looks: readonly string[];
  /* rotations.rs PLAYED_PU and GRAVITY_PU */
  playedPu: readonly string[];
  gravityPu: readonly string[];
  /* room.rs POWERUPS (constants.ts POWERUPS), the order a pool is read in */
  powerups: readonly string[];
  /* custom.rs custom_pu_kinds' default: rules.ts powerupsFor({}, false) */
  customPu: readonly string[];
  /* custom.rs map_problem's modes, and rotations.rs playable()'s */
  modes: readonly string[];
  playModes: readonly string[];
  /* peopleonly.rs PEOPLE_ONLY_MODES: the modes it plays people only (their bots think inside the Node room) */
  peopleOnly: readonly string[];
  /* script.rs PROTO_NAMES: names a map script may not use (scriptroom.rs script_ok) */
  protoNames: readonly string[];
  /* modebrain.rs MODES: the modes the bot brain plays (the mini-game's id, else the map's mode) */
  brainModes: readonly string[];
  /* gravbrain.rs GRAV_MINIS: the mini-games on a gravity map whose bots come from the brain with the gravity block */
  gravMinis: readonly string[];
  /* gravbrain.rs GRAV_MODES: the map modes a gravity map plays besides the flags whose bots come from the brain with the
     gravity block; modebrain.rs GRAV_BLOCK_MODES: those whose mode block rides with it */
  gravModes: readonly string[];
  gravBlockModes: readonly string[];
  /* modebrain.rs GRAV_BLOCK_MINIS: the mini-games on a gravity map whose block rides with the gravity block */
  gravBlockMinis: readonly string[];
  /* rotations.rs PLAYED_OBJ: the free objects it plays on a top-down map, on the ground (traps.rs) */
  playedObj: readonly string[];
  /* items.rs PLAYED: the items an item pad may hold */
  /* the item pads a multi-layer map took before 0d8495e0d (items.rs PLAYED, gone from the Rust source since): read for
     the feat a layered map's other pads ask, custom-layer-items (rustMapFeats) */
  itemKinds: readonly string[];
  /* items.rs PLAYED_FLAT (16e483767): the item pads played on a map of one floor (Hover and Tilt too) */
  itemKindsFlat: readonly string[];
  /* freeobjs.rs PLAYED: the free objects it plays on a top-down capture the flag or neutral flag map */
  freeObj: readonly string[];
  /* mini.rs GAMES: the mini-games it plays; rotations.rs MINI_MAPS: each one's built-in maps' fields and tiles */
  miniGames: readonly string[];
  miniMaps: Readonly<Record<string, { extra: readonly string[]; tiles: string }>>;
  /* party.rs POOL: the games Party mode may pick */
  partyPool: readonly string[];
  /* layers.rs: MAX_LAYERS (the ground counted), MAP_KEYS (a layered map's own fields), LAYER_KEYS (a layer's),
     LAYER_TILES (every layer's, the ground's included), LAYER_PU (the powerups a layered map's game gives) */
  maxLayers: number;
  mapKeys: readonly string[];
  layerKeys: readonly string[];
  layerTiles: string;
  layerPu: readonly string[];
  /* contraptions.rs: CT_MAX, CT_PROPS; ctread.rs CT_KINDS; cad.rs CAD_MATS (a material's code, from 1) */
  ctKinds: readonly string[];
  ctMax: number;
  ctProps: number;
  ctMats: readonly string[];
}
/* rotations.rs TILES' second group (8efd5561d, custom-oneway): one-way walls, straight and diagonal; a top-down map using
   one needs custom-oneway (rustMapFeats) */
const RUST_ONEWAY_TILES = 'EWNSLHCM';
/* rotations.rs TILES' groups three to seven (10d4bc053): timed doors (custom-doors), swap pads (custom-swappads), portal
   exits (custom-exits), checkpoints, the egg's tile and the gravity pieces' tiles as plain floor (custom-exits too),
   magnet walls (custom-magnets); top-down only (rustMapFeats) */
const RUST_TILES2 = { doors: 'tT', swappads: '-', exits: 'P', pieces: 'ceqs:|/,', magnets: '+' } as const;
/* TILES' eighth group and GRAV_TILES' eighth (rust-gaps-2, 2a34d3011, custom-map-keys): stairs on a map of one floor; on a
   gravity map also the egg's tile and Rally's ball on a map of another mode */
const RUST_STAIRS_TILES = '}{!;»«¯¸', RUST_GRAV_STAIRS_TILES = '}{!;»«¯¸Qe';
/* rotations.rs MARK_KINDS (shared/minis/marks.ts MARK_KINDS): every mark kind, on every map since rust-gaps-2 */
const RUST_MARK_KINDS: readonly string[] = ['hill', 'ball', 'target', 'hoop', 'core', 'coin', 'pin', 'pad', 'serve', 'puck', 'field', 'life', 'boost', 'boostbig', 'goal'];
/* rotations.rs PIECE_OBJ: the gravity pieces' free objects on a top-down map of one floor (rust-gaps-2; not kickers) */
const RUST_PIECE_OBJS: readonly string[] = ['spring', 'fan', 'lowg', 'flip', 'rail', /* (b8bb67747: free kickers, custom-kickers) */ 'kicker'];
/* rotations.rs playable_as: the modes a gravity map may be (bea17659c: all but the flag modes people only there) */
const RUST_GRAVITY_MODES: readonly string[] = ['ctf', 'nf', 'infect', 'trails', 'egg', 'disc', 'rally', 'race', 'knock', 'hang', /* (e31063b63: a gravity game's user map) */ 'mini'];
/* rotations.rs MINI_SHELL_TILES (e31063b63): the tiles a user's map of Boostball or Skate rink, under the arena's
   ceiling, may add to its game's own; MINI_OWN_ROW: the games whose user maps keep to their own row, any id, with free
   objects of their own maps' kind only */
/* (rs-water: and water, custom-water-2) */
const RUST_MINI_SHELL_TILES = '%GO6oRBY[]e?';
/* rotations.rs SKATE_SHELL_TILES (custom-skate-tiles, tsoff-7): and the tiles a Skate rink map under its ceiling plays
   beside those */
const RUST_SKATE_SHELL_TILES = '$&()*+05=@EPTV_cfgikmntuwz~¡¢£¤¦§¨¬°±÷';
/* rotations.rs SHELL_OUT (rs-pieces-1): the games whose user maps still keep an arena with a ceiling out; every other
   game's user map takes one (custom-mini-shell: rustMapFeats) */
const RUST_MINI_SHELL_OUT: readonly string[] = ['tilt', 'cannons'];
/* rotations.rs MINI_CHECKED (8991f075c): the game's own keys a user's map still has checked as any map's (its props by
   contraptions.rs, its marks by kind), so they aren't handed to playable_as as the game's own */
const RUST_MINI_CHECKED: readonly string[] = ['contraptions', 'marks'];
/* layers.rs BALL_MODES (e21e92bc2): the modes with a ball of their own played on a multi-layer map */
const RUST_LAYER_BALL_MODES: readonly string[] = ['egg', 'disc', 'rally'];
/* layers.rs LAYER_MINIS (5cb63643a): the mini-games played on a multi-layer map (then not Curling, Dungeon, Boss fight, the
   gravity games or the arenas with a ceiling: each joined since, as marked) */
/* layers.rs GRAV_LAYER_TILES (815f006ec .. 74ae5e009): the tiles a side-view gravity map's ground and layers may hold, in
   its groups: the base (custom-layer-gravity), black and white holes and conveyors (custom-layer-grav-pushes), the
   hazards (custom-layer-grav-hazards), the ball pit (custom-layer-grav-pit), the ramps (custom-layer-grav-ramps) */
const RUST_GRAV_LAYER_TILES = { base: '.# 7913&$rbRBomn@*%Y[]' + '}{!;»«¯¸' + 'iu=~()±xgkhjUIJKdD_' + 'EWNSLHCM' + 'tT-P' + 'Op' + 'c50:|/,+qseQ' + '?§V', pushes: 'Gw6482fyla', hazards: '÷¦¨¤¬z£¢¥¡¿©', pit: '°', ramps: '><^vAFZX' } as const;
/* layers.rs GRAV_LAYER_MODES (the last four since custom-layer-grav-modes), GRAV_MAP_KEYS */
const RUST_GRAV_LAYER_MODES: readonly string[] = ['ctf', 'nf', 'hang', 'egg', 'disc', 'rally', 'infect', 'trails', 'knock', 'race'];
const RUST_GRAV_MAP_KEYS: readonly string[] = ['gravity', 'checkpoints', 'checkpointPick', 'gravityStyle', /* (17f7f9276) */ 'wallJump', /* (stomp) */ 'stomp', /* (grav-jumps) */ 'jumps'];
/* the tiles and free objects a props map kept out before (contraptions.rs NO_TILES and NO_OBJS until rs-lprops): beside
   props they ask custom-props-pieces on a map of one floor (f9deff976), custom-layer-props-pieces on a multi-layer one */
const RUST_PROPS_PIECE_TILES = '><^vAFZX6482fyla§?O50¦¨¤¬÷z£¢¥¡¿©w';
const RUST_PROPS_PIECE_OBJS: readonly string[] = ['bumper', 'conveyor', 'water', 'whitehole'];
const gravLayerTiles = () => Object.values(RUST_GRAV_LAYER_TILES).join('');
const RUST_LAYER_MINIS: readonly string[] = ['knockout', 'spleef', 'potato', 'redlight', 'keepaway', 'freeze', 'gold', 'chairs', 'paint', 'memory', 'hockey', 'dodge', 'wisp', 'koth', 'joust', 'survival', 'simon', 'jugg', 'gungame', 'arrows', 'deatharrows', 'herd', 'bowling', 'cannons', /* (custom-layer-tilt, custom-layer-curling, custom-layer-dungeon, custom-layer-bossfight) */ 'tilt', 'curling', 'dungeon', 'bossfight', /* (custom-layer-grav-minis) */ 'hoops', 'volley', 'heavyweights', 'ledgearrows', /* (custom-layer-shell) */ 'boostball', 'skate', /* (volley-sand, volley-water) */ 'sandvolley', 'watervolley'];
/* layers.rs GRAV_LAYER_MINIS (custom-layer-grav-minis): the gravity games a side-view map with layers plays */
const RUST_GRAV_LAYER_MINIS: readonly string[] = ['hoops', 'volley', 'heavyweights', 'ledgearrows', /* (rs-layers5: Boss fight's side view, custom-layer-grav-boss) */ 'bossfight', /* (volley-sand, volley-water) */ 'sandvolley', 'watervolley'];
/* layers.rs STAIR_TILES: the stairs up and down, on every layer of a layered Dungeon or Boss fight map (custom-layer-dungeon) */
const RUST_STAIR_TILES = '!};{¯»¸«';
/* rotations.rs DG_LAYERS: the games of MINI_OWN_ROW a multi-layer map plays (custom-layer-dungeon, custom-layer-bossfight) */
const RUST_DG_LAYERS: readonly string[] = ['dungeon', 'bossfight'];
/* (Builder run: its prize and no-build marks are no other mode's; no free objects, 'none' is no object's kind) */
const RUST_MINI_OWN_ROW: Readonly<Record<string, string>> = { dungeon: 'saw', bossfight: 'platform', builder: 'none' };
/* rotations.rs grav_free_mode: a gravity map of a mode past the flags whose free objects are a flag map's (97811f95d,
   f9675e736) */
const gravFreeMode = (def: J) => isObj(def) && rustMapGravity(def) > 0 && ['infect', 'trails', 'egg', 'disc', 'race', 'rally', 'knock', 'hang'].includes(def.mode as string);
/* rotations.rs GRAV_TILES' second group (6038efde2, gravity-2): the neutral flag and end zones, ice and mud, rubber and
   cushion walls, speed tiles, gates and their buttons, button walls and low walls; a gravity map using one needs
   gravity-2 (rustMapFeats) */
const RUST_GRAV2_TILES = 'Y[]iu=~()±xgkhjUIJKdD_';
/* its third group (6cd0d0cd0, gravity-pieces): grind rails and kickers, bumper posts, magnet walls, loops; a gravity map
   using one needs gravity-pieces (rustMapFeats) */
const RUST_GRAV_PIECES_TILES = '/,O+qs';
/* its fourth group (fcc10602a, gravity-water): water, sand, cannons, the ball pit; a gravity map using one needs
   gravity-water (rustMapFeats) */
const RUST_GRAV_WATER_TILES = '?§V°';
/* its fifth group (5f1b2e8a4, gravity-hazards): portals, conveyors, black and white holes, ramps' lips, the hazards; a
   gravity map using one needs gravity-hazards (rustMapFeats) */
const RUST_GRAV_HAZARD_TILES = 'p6482fylaGw><^vAFZX¦¨¤¬z£¢¥¡¿©';
/* rotations.rs grav_objects_ok's gravity pieces (e58383ff7, gravity-free-pieces): springs, fans, kickers, low gravity
   and flip zones, rails */
/* layers.rs LAYER_TILES' second group: one-way walls, timed doors, swap pads, portal exits, checkpoints, the egg's tile,
   rally balls, the gravity pieces' tiles as floor, low walls, springs, fans and magnet walls on any layer of a multi-layer
   map (e3557bdce, custom-layer-tiles) */
const RUST_LAYER_TILES2 = 'EWNSLHCMtT-PceQqs:|/,+_50';
/* its third group: ramps on any layer (0e4d86d1d, custom-layer-ramps) */
const RUST_LAYER_TILES3 = '><^vAFZX';
/* layers.rs MAP_KEYS' first ten and LAYER_KEYS' last two: a multi-layer map's powerup rotation and reroll, Team sling,
   Tethers, Jumping, timed runs, marks, bumper kicks and spawn options, and a layer's own powerup rotation and bumper kicks
   (0b79be127, custom-layer-keys; rotations.rs still checks their values) */
const RUST_LAYER_MAP_KEYS2: readonly string[] = ['puRotate', 'puReroll', 'sling', 'tether', 'jump', 'timedRuns', 'marks', 'bumperKick', 'spawnOpts', 'spawnAll'];
const RUST_LAYER_KEYS2: readonly string[] = ['puRotate', 'bumperKick'];
/* rotations.rs GRAV_TILES' seventh group: timed doors, swap pads and portal exits on a gravity map (8dee0fb1b, gravity-doors) */
const RUST_GRAV_DOORS_TILES = 'tT-P';
const RUST_GRAV_PIECE_OBJS: readonly string[] = ['spring', 'fan', 'kicker', 'lowg', 'flip', 'rail'];
export const RUST_MAP: RustMapConsts = {
  /* (rust-floors: mud u, the conveyors 6 4 8 2 f y l a, sand §; rust-party-7: bumper posts O; layers P0: low walls _,
     button walls d D) */
  tiles: '.i# 7913=~&$rbRBomn@xgkUIJKhj*Y%[]()±pQ><^vAFZXu6482fyla§O_dD50¦¨¤¬÷z£¢¥¡¿©?' + /* (84176455c: black and white holes) */ 'Gw' + /* (bea17659c: cannons and ball pits) */ 'V°' + RUST_ONEWAY_TILES + RUST_TILES2.doors + RUST_TILES2.swappads + RUST_TILES2.exits + RUST_TILES2.pieces + RUST_TILES2.magnets + RUST_STAIRS_TILES,
  /* (and RUST_GRAV2_TILES, RUST_GRAV_PIECES_TILES, RUST_GRAV_WATER_TILES, RUST_GRAV_HAZARD_TILES) */
  gravTiles: '.# 7913&$rbRBomn@*%50c÷:|' + RUST_GRAV2_TILES + RUST_GRAV_PIECES_TILES + RUST_GRAV_WATER_TILES + RUST_GRAV_HAZARD_TILES + RUST_ONEWAY_TILES + RUST_GRAV_DOORS_TILES + RUST_GRAV_STAIRS_TILES,
  gravityOpen: true,
  keys: ['boost', 'boostInf', 'traps', 'tracks', 'abilities', 'holdWin', 'puMystery', 'conveyorSpeed', 'gravity', 'checkpoints', 'checkpointPick', 'gravityStyle', 'id', 'name', 'author', 'mode', 'description', 'tiles', 'links', 'portals', 'oneWay', 'oneWayWeight', 'tileTeam', 'portalRest', 'portalRestAll', 'tileRest', 'puPick', 'puPickAll', 'buttonHold', 'buttonHoldAll', 'spawnZones', 'scoreIn', 'powerups', 'editors', 'wallMat', 'bouncy', 'pieceOpts', 'collisions', 'tagging', 'shapes', 'terrain', /* (84176455c: the holes' strength and reach) */ 'holes', /* (5935f1173: bumpers' own kicks, spawns' radii and weights) */ 'bumperKick', 'spawnOpts', 'spawnAll', /* (8c997902f: rotating and unclaimed orbs, Team sling, Tethers) */ 'puRotate', 'puReroll', 'sling', 'tether', /* (17f7f9276: wall jump switched off on a gravity map) */ 'wallJump', /* (rust-gaps-6 and -7: a player's home, the floor's timed tilt) */ 'place', 'tilt', /* (Stomp's default: stomp) */ 'stomp'],
  looks: ['source', 'wallStyle', 'minimap', 'chatBubbles', 'created', 'updated', 'floor', 'tags', 'art', 'signs', 'classic', 'viewZoom', /* (map-view) */ 'view', /* (world-door) */ 'doors'],
  /* (rust-powers-1: every flat-map powerup; not the gravity five) */
  playedPu: ['grip', 'blast', 'hunter', 'freeze', 'invis', 'shrink', 'grow', 'light', 'dash', 'magnet', 'repel', 'bouncy', 'brake', 'oil', 'mine', 'blink', 'swap', 'grapple', 'shock', 'sitter', 'slowmo', 'heavy', /* (pu-rocket, pu-spin: rustMapFeats, rustPuFeats) */ 'rocket', 'spin'],
  gravityPu: ['triple', 'walljump', 'glide', 'pound', 'jet'],
  powerups: POWERUPS,
  customPu: ['grip', 'blast', 'hunter', 'freeze', 'dash', 'oil', 'grapple', 'shock', 'sitter', 'slowmo'],
  /* (f9675e736: Hangout, people only) */
  modes: ['ctf', 'nf', 'egg', 'disc', 'rally', 'infect', 'trails', 'race', 'knock', 'hang'],
  playModes: ['ctf', 'nf'],
  peopleOnly: ['egg', 'disc', 'rally', 'infect', 'trails', 'race'],
  /* (modebrain.rs MODES, then brainx.rs MODES_B: 9d20f3682) */
  /* (and 412bb56ed: Reach the goal, King of the hill, Survival, Juggernaut, Joust, Gun game, Tilt maze) */
  /* (b2b9b00dc: Basketball, Volleyball, Heavyweights, Ledge arrows) */
  gravMinis: ['hoops', 'volley', 'heavyweights', 'ledgearrows', /* (volley-sand, volley-water) */ 'sandvolley', 'watervolley'],
  /* (f668c4803) */
  gravModes: ['infect', 'trails', 'knock', 'race', 'egg', 'disc', 'rally', 'hang'],
  gravBlockModes: ['infect', 'trails', 'knock', 'race'],
  /* (d8dbaf10c: Boss fight) */
  gravBlockMinis: ['bossfight'],
  /* (60513f274: Dungeon) */
  brainModes: ['keepaway', 'freeze', 'potato', 'infect', 'knock', 'knockout', 'dungeon', /* (54c5c4cf0: Boss fight off its gravity map) */ 'bossfight', 'goal', 'simon', 'gold', 'chairs', 'paint', 'memory', 'redlight', 'spleef', 'hockey', 'dodge', 'wisp', 'race', 'trails', 'koth', 'survival', 'jugg', 'joust', 'gungame', 'tilt', 'arrows', 'deatharrows', 'boostball', 'skate', 'herd', 'curling', 'bowling', 'cannons'],
  /* (hazards part 2, f137cf176: crushers, platforms, moving floors) */
  playedObj: ['laser', 'trap', 'saw', 'crusher', 'platform', 'mfloor'],
  /* (8cb65577d: item pads of these; Hover or Tilt pads not) */
  itemKinds: ['dash', 'blink', 'bomb', 'mine'],
  itemKindsFlat: ['dash', 'blink', 'hover', 'bomb', 'mine', 'tilt'],
  /* (ce9d2a8cc: free objects) */
  /* (7d23cd4e1: conveyor strips; 84176455c: black and white holes) */
  freeObj: ['sign', 'gate', 'block', 'magnet', 'spike', 'bumper', 'boost', 'powerup', 'portal', 'water', 'conveyor', 'blackhole', 'whitehole'],
  /* (500dc1857: multi-layer maps) */
  maxLayers: 4,
  /* (8ea7ea35c: objects, every layer's: layers.rs obj_ok) */
  /* (7d96cc8e0: conveyorSpeed, every layer's belts) */
  /* (66cc2b892: holes, every layer's) */
  /* (7d47b26be: traps and tracks, every layer's) */
  /* (ffba98d16: contraptions, on any floor) */
  mapKeys: [/* (pad-instant) */ 'padInstant', /* (rs-layers5: custom-layer-shell, an arena with a ceiling; terrain, which neither room plays with layers) */ 'shell', 'terrain', /* (rs-layers2: custom-layer-boost) */ 'boost', 'boostInf', 'place', /* (custom-layer-grav-minis: Heavyweights' camera, a look) */ 'viewZoom', /* (map-view: a map's best view, a look) */ 'view', /* (world-door: a map's doors, a look) */ 'doors', /* (custom-layer-tilt: top-down only) */ 'tilt', /* (5cb63643a: custom-layer-minis) */ 'mini', /* (420b4e0da: custom-layer-race) */ 'race', /* (ba09fbf59: custom-layer-knock) */ 'sumo', /* (923cb248e: custom-layer-goal) */ 'goal', /* (4de408c4d: custom-layer-abilities) */ 'abilities', /* (0b79be127: custom-layer-keys) */ ...RUST_LAYER_MAP_KEYS2, 'contraptions', 'traps', 'tracks', 'holes', 'conveyorSpeed', 'objects', 'id', 'name', 'author', 'mode', 'description', 'tiles', 'layers', 'links', 'portals', 'oneWay', 'oneWayWeight', 'tileTeam', 'portalRest', 'portalRestAll', 'tileRest', 'puPick', 'puPickAll', 'buttonHold', 'buttonHoldAll', 'spawnZones', 'scoreIn', 'powerups', 'editors', 'wallMat', 'bouncy', 'pieceOpts', 'shapes', 'drawn', 'holdWin', 'puMystery', 'collisions', 'tagging', 'game', 'source', 'wallStyle', 'minimap', 'chatBubbles', 'created', 'updated', 'floor', 'tags', 'art', 'signs', 'classic'],
  layerKeys: ['traps', 'holes', 'conveyorSpeed', 'kind', 'name', 'tiles', 'signs', 'wallStyle', 'tileTeam', 'wallMat', 'pieceOpts', 'shapes', 'portalRest', 'tileRest', 'puPick', 'buttonHold', 'spawnOpts', /* (0b79be127: custom-layer-keys) */ ...RUST_LAYER_KEYS2],
  /* (8ea7ea35c: water ?) */
  /* (7d96cc8e0: the conveyors and sand) */
  /* (66cc2b892: black and white holes) */
  /* (7d47b26be: the hazard tiles) */
  /* (377bcb8c6: cannons on every layer, the ball pit on the ground only) */
  layerTiles: '.i# 7913=~&$rbRBomn@xgkUIJKhj*Y%[]()±pudDO}{!;»«¯¸?6482fyla§Gw¦¨¤¬÷z£¢¥¡¿©V°' + RUST_LAYER_TILES2 + RUST_LAYER_TILES3,
  /* (e799d6e54: crates and movable blocks) */
  ctKinds: ['spinner', 'pendulum', 'turnstile', 'seesaw', 'flap', 'slider', 'crate', 'tramp', 'bridge', 'glass', 'dropper', 'launcher', 'catapult'],
  ctMax: 64,
  ctProps: 24,
  ctMats: ['rubber', 'cushion', 'sticky', 'slick', 'ice', 'metal', 'bouncy'],
  layerPu: ['grip', 'blast', 'hunter', 'freeze', 'invis', 'shrink', 'grow', 'light', 'dash', 'magnet', 'repel', 'bouncy', 'brake', 'oil', 'mine', 'blink', 'swap', 'grapple', 'shock', 'sitter', 'slowmo', 'heavy'],
  /* (1427f0b65: Party mode's pool) */
  partyPool: ['keepaway', 'koth', 'spleef', 'potato', 'chairs', 'redlight', 'survival', 'freeze', 'jugg', 'joust', 'gungame', 'paint', 'gold', 'memory', 'hockey', 'bowling', 'dodge', 'hoops', 'volley', 'sandvolley', 'watervolley', 'arrows', 'deatharrows', 'ledgearrows', 'wisp', 'knockout', 'heavyweights'],
  /* (4797f77c7: custom games on the mini-games' own maps; 1427f0b65 adds Boostball's Skyvault) */
  /* (883f274dd: Dungeon, people only) */
  /* (54088b9fe: Boss fight, people only) */
  miniGames: ['dungeon', 'bossfight', 'knockout', 'spleef', 'potato', 'redlight', 'keepaway', 'freeze', 'gold', 'chairs', 'paint', 'memory', 'hockey', 'dodge', 'wisp', 'koth', 'joust', 'survival', 'simon', 'tilt', 'hoops', 'volley', 'heavyweights', 'jugg', 'gungame', 'arrows', 'deatharrows', 'ledgearrows', 'boostball', 'skate', 'herd', 'curling', 'bowling', 'cannons', /* (volley-sand, volley-water) */ 'sandvolley', 'watervolley', /* (mini-builder) */ 'builder'],
  miniMaps: {
    knockout: { extra: [], tiles: ' #.1379Obr' },
    spleef: { extra: ['jump', 'traps', 'spawnZones'], tiles: '#÷' },
    potato: { extra: ['jump'], tiles: '#.1379Obor' },
    redlight: { extra: ['jump'], tiles: '#.17O]biru' },
    keepaway: { extra: [], tiles: '#.1379bor' },
    freeze: { extra: [], tiles: '#.1379bor' },
    gold: { extra: [], tiles: '#.[]bmnr' },
    chairs: { extra: [], tiles: '#.1379Obrx' },
    paint: { extra: ['tileTeam'], tiles: '#.Obor' },
    memory: { extra: ['marks', 'jump'], tiles: '#.Obor' },
    hockey: { extra: ['marks'], tiles: '#.1379[]bior' },
    dodge: { extra: ['marks'], tiles: '#.Obor' },
    wisp: { extra: [], tiles: '#.1379bor' },
    koth: { extra: ['marks'], tiles: '#.1379Obor' },
    joust: { extra: [], tiles: '#.1379bor' },
    survival: { extra: ['jump'], tiles: '#.1379Obor' },
    simon: { extra: [], tiles: '#.1379?Obiru§' },
    tilt: { extra: ['tilt'], tiles: '#*.]br' },
    hoops: { extra: ['gravity'], tiles: '#.135[]beor' },
    volley: { extra: ['gravity'], tiles: '#.13579=bor~' },
    sandvolley: { extra: ['gravity'], tiles: '#.13579=bor~§' },
    watervolley: { extra: ['gravity'], tiles: '#.13579=bor~?' },
    heavyweights: { extra: ['gravity', 'viewZoom'], tiles: ' #.13br' },
    jugg: { extra: [], tiles: '#*.@bor' },
    gungame: { extra: [], tiles: '#.1379bor' },
    arrows: { extra: ['abilities'], tiles: '#.br' },
    deatharrows: { extra: ['abilities'], tiles: '#.br' },
    ledgearrows: { extra: ['gravity', 'abilities'], tiles: ' #.br' },
    boostball: { extra: ['jump', 'boost', 'shell', 'terrain', 'marks', 'game'], tiles: '#.1379[]br' },
    skate: { extra: ['jump', 'boost', 'boostInf', 'shell', 'terrain'], tiles: '#.br' },
    /* (f73aeab92: Herding's Pasture and Curling's Sheet, their crates: mini7.rs) */
    herd: { extra: ['contraptions'], tiles: '#.orb[]' },
    curling: { extra: ['contraptions', 'marks'], tiles: '#iObr' },
    /* (883f274dd: Dungeon's saws ride tracks, its doors are button walls) */
    dungeon: { extra: ['tracks', 'objects', 'game'], tiles: '#*.bdr' },
    /* (00ec3c32b: Bowling's Alley, its pins crates) */
    bowling: { extra: ['contraptions'], tiles: '#.uirb' },
    /* (54088b9fe: Boss fight's side-view pit, its platform on a track) */
    bossfight: { extra: ['gravity', 'gravityStyle', 'tracks', 'objects', 'game'], tiles: '#.Dbd÷r' },
    /* (72c4f9fc3: Cannon wars' Siege, its forts' glass, its cannons V) */
    cannons: { extra: ['contraptions', 'pieceOpts'], tiles: '#.rbV[]o' },
    /* (mini-builder: Builder run, builder.rs: a gravity map with prize, exit and no-build marks) */
    builder: { extra: ['gravity', 'marks'], tiles: ' #.1379br' },
  },

  protoNames: ['constructor', '__defineGetter__', '__defineSetter__', 'hasOwnProperty', '__lookupGetter__', '__lookupSetter__', 'isPrototypeOf', 'propertyIsEnumerable', 'toString', 'valueOf', '__proto__', 'toLocaleString'],
};
/* custom.rs map_problem's reasons, in its order (the close reason after "1013 ") */
const RUST_MAP_WHYS = ['map missing', 'map mode', 'map rules', 'map features', 'map limits', 'map powerups', 'map engine'] as const;
type RustMapWhy = (typeof RUST_MAP_WHYS)[number];

type J = unknown;
const isObj = (v: J): v is Record<string, J> => !!v && typeof v === 'object' && !Array.isArray(v);
/* rotations.rs empty(): a value that sets nothing (JSON null, false, "", [], {}, 0; a field JSON would drop) */
const empty = (v: J) => v === undefined || v === null || v === false || v === '' || v === 0 || (Array.isArray(v) && !v.length) || (isObj(v) && !Object.keys(v).length);
/* chars as Rust's str::chars (code points) */
const chars = (s: string) => [...s];

/* gravity.rs map_gravity: the map's gravity (a number over 0), else 0 (top-down) */
const rustMapGravity = (def: J) => (isObj(def) && typeof def.gravity === 'number' && def.gravity > 0 ? def.gravity : 0);

/* script.rs proto_names: a word (ASCII letters, digits, _) that is one of the Object.prototype names */
function protoNames(src: string, c: RustMapConsts): boolean {
  for (const w of src.split(/[^A-Za-z0-9_]/)) if (w && c.protoNames.includes(w)) return true;
  return false;
}
/* script.rs gives: every give(..., "kind") call of the program, its kind when written as text, null when worked out as
   it runs (the global initial values, every handler's and function's body; a function of the script's own named give
   is not one) */
type SExpr = { k: string; f?: string; a?: SExpr[]; user?: number; o?: SExpr; e?: SExpr; v?: J };
type SStmt = { k: string; e?: SExpr; c?: SExpr; t?: SStmt[]; f?: SStmt[]; b?: SStmt[]; n?: SExpr | string };
function scriptGives(prog: { globals: { e: SExpr | null }[]; handlers: { body: SStmt[] }[]; funcs: { body: SStmt[] }[] }): (string | null)[] {
  const out: (string | null)[] = [];
  const ex = (e: SExpr | undefined | null): void => {
    if (!e) return;
    if (e.k === 'call') {
      if (e.f === 'give' && e.user === undefined) out.push(e.a?.[1]?.k === 'str' ? String(e.a[1].v) : null);
      for (const x of e.a ?? []) ex(x);
    } else if (e.k === 'field') ex(e.o);
    else if (e.k === 'un') ex(e.e);
    else if (e.k === 'bin') {
      ex((e as { a?: SExpr }).a as SExpr);
      ex((e as { b?: SExpr }).b as SExpr);
    }
  };
  const st = (list: SStmt[] | undefined): void => {
    for (const s of list ?? []) {
      if (s.k === 'let' || s.k === 'set' || s.k === 'expr') ex(s.e);
      else if (s.k === 'if') (ex(s.c), st(s.t), st(s.f));
      else if (s.k === 'while') (ex(s.c), st(s.b));
      else if (s.k === 'repeat') (ex(s.n as SExpr), st(s.b));
      else if (s.k === 'for' || s.k === 'after') (ex(s.e), st(s.b));
      else if (s.k === 'return') ex(s.e);
    }
  };
  for (const g of prog.globals) ex(g.e);
  for (const h of prog.handlers) st(h.body);
  for (const f of prog.funcs) st(f.body);
  return out;
}
/* scriptroom.rs script_ok: a map script tb-rooms plays as the Node room does: blank, or one that compiles (the same
   language, shared/mapScript.ts compileScript, which script.rs mirrors step for step), uses no Object.prototype name,
   and gives only kinds it plays, each written as text */
function rustScriptOk(src: J, c: RustMapConsts = RUST_MAP): boolean {
  if (typeof src !== 'string') return false;
  if (!src.trim()) return true;
  if (protoNames(src, c)) return false;
  const { prog } = compileScript(src);
  if (!prog) return false;
  return scriptGives(prog as never).every((k) => k !== null && c.playedPu.includes(k));
}

/* objects.rs truthy: JavaScript's truthiness for a JSON value */
const truthy = (v: J) => (v === null || v === undefined ? false : typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 && !Number.isNaN(v) : typeof v === 'string' ? v.length > 0 : true);
/* drawn.rs playable: MapDef.drawn as the Rust room plays it (CAD drawn walls too since ccac402d2): any, but no movable
   shape on the map (movable.ts movablesOf's drawn ones, which cad.rs movables_of mirrors). A list that isn't one is
   none, as the Rust room reads it */
function rustDrawnOk(def: J): boolean {
  if (!isObj(def)) return false;
  const lists = (d: Record<string, J>) => ({ ...d, drawn: Array.isArray(d.drawn) ? d.drawn : undefined });
  const layers = Array.isArray(def.layers) ? def.layers.map((L) => (isObj(L) ? lists(L) : {})) : undefined;
  try {
    /* (a movable one on a map whose props it plays: contraptions.rs map_ok, 7a4ae0760) */
    return movablesOf({ ...lists(def), ...(layers ? { layers } : {}) } as never).drawn.length === 0 || rustPropsMapOk(def);
  } catch {
    return false;
  }
}

/* rotations.rs on_ground: an object's layer none, not a whole number, or the ground */
const onGround = (o: Record<string, J>) => typeof o.layer !== 'number' || !Number.isInteger(o.layer) || o.layer <= 0;
/* rotations.rs objects_ok: free objects that are all ones it plays (PLAYED_OBJ, on the ground) */
/* (and item pads of the kinds items.rs plays, a pad with no item being nothing) */
const itemPadOk = (o: Record<string, J>, c: RustMapConsts) => o.kind === 'item' && (!isObj(o.params) || typeof o.params.it !== 'string' || c.itemKinds.includes(o.params.it));
/* (16e483767: on a map of one floor the pads of PLAYED_FLAT, Hover and Tilt too, and tilt switches, kind tilt) */
const flatItemOk = (o: Record<string, J>, c: RustMapConsts) => (o.kind === 'item' && (!isObj(o.params) || typeof o.params.it !== 'string' || c.itemKindsFlat.includes(o.params.it))) || o.kind === 'tilt';
/* freeobjs.rs played: a free object of a kind it plays (a block only a fixed one), and map_ok: on a capture the flag or
   neutral flag map that isn't a Reach the goal map (the caller checks top-down) */
const freeObjOk = (o: Record<string, J>, c: RustMapConsts) => typeof o.kind === 'string' && c.freeObj.includes(o.kind) && !(o.kind === 'block' && isObj(o.params) && truthy(o.params.mov));
const rustFreeObjMap = (def: J) => isObj(def) && (def.mode === 'ctf' || def.mode === 'nf') && !rustGoalOn(def);
/* spares.rs: a map ball, red, blue or neutral (6242ab4cc) */
/* (map balls, spares.rs; and elastic bands, belts.rs, since 8dee0fb1b) */
const mapBallOk = (o: Record<string, J>) => o.kind === 'ball' || o.kind === 'band';
/* rotations.rs dropped (rust-gaps-2): an object on a layer the map doesn't have, which objects.ts cleanObject drops */
const droppedObj = (o: Record<string, J>, layers: number, c: RustMapConsts) => typeof o.layer === 'number' && Number.isInteger(o.layer) && o.layer > Math.min(layers, c.maxLayers - 1);
/* rotations.rs n_layers: the layers a map has above the ground */
const nLayers = (def: J) => (isObj(def) && Array.isArray(def.layers) ? def.layers.length : 0);
/* rotations.rs free_here (rust-gaps-1): a map whose free objects and bands play: capture the flag and neutral flag (not a
   goal map), a Reach the goal map, Hangout, Eggball, Frisbee, Rally, Infection, Light trails, Knockout, and a gravity map
   of a mode grav_free_mode takes; balls_here (rust-gaps-3): map balls on the same maps */
/* (and mini_free since e31063b63: a mini-game's user map) */
const freeHere = (def: J) => rustFreeObjMap(def) || rustGoalOn(def) || (isObj(def) && ['hang', 'egg', 'disc', 'rally', 'infect', 'trails', 'knock', 'mini'].includes(def.mode as string)) || gravFreeMode(def);
const ballsHere = freeHere;
/* a neutral map ball: its team not 1 or 2 */
const neutralBall = (o: J) => isObj(o) && o.kind === 'ball' && !(isObj(o.params) && (o.params.team === 1 || o.params.team === 2));
/* (and, `mov`, movable blocks and anvils (40fb51805): props, contraptions.rs, on a map whose props it plays) */
/* (and, `layered`, a multi-layer map's objects on any of its layers: layers.rs playable checks their kinds, 8ea7ea35c;
   and on it elastic bands, 45084ce99) */
/* (rust-gaps-1: `free` the freeobjs kinds and bands, map balls only where `balls`; rust-gaps-2: an object on a layer the
   map lacks is dropped, and on a map of one floor the gravity pieces' springs, fans, zones and rails; rust-gaps-8: free
   cannons there) */
const rustObjectsOk = (v: J, c: RustMapConsts = RUST_MAP, free = false, balls = false, mov = false, layered = false, layers = 0) => Array.isArray(v) && v.every((o) => isObj(o) && (droppedObj(o, layers, c) || (((typeof o.kind === 'string' && c.playedObj.includes(o.kind)) || /* (0d8495e0d: on a layered map too) */ flatItemOk(o, c) || (free && freeObjOk(o, c)) || (free && o.kind === 'band') || (balls && o.kind === 'ball') || (mov && ((o.kind === 'block' && isObj(o.params) && truthy(o.params.mov)) || o.kind === 'anvil')) || /* (13efb26e0: on a layered map too, each on its layer, custom-layer-pieces) */ (typeof o.kind === 'string' && (RUST_PIECE_OBJS.includes(o.kind) || o.kind === 'cannon')) || (layered && o.kind === 'band')) && (layered || onGround(o)))));
/* rotations.rs grav_objects_ok: a side-view gravity map's free objects, all on the ground: the hazards' (5f1b2e8a4),
   item pads of the kinds items.rs plays and, on a capture the flag or neutral flag map (free), the kinds freeobjs.rs
   plays and map balls (18a2ee333), and the gravity pieces' (e58383ff7); not props or cannons */
/* (and bands among the free ones, movable blocks and anvils on a map whose props it plays: 97811f95d) */
/* (rust-gaps-1, -2, -8: the same split of `free` and `balls`, dropped objects, and free cannons) */
/* (on a gravity map with layers, objects on any layer: 2f0a1d11e) */
const rustGravObjectsOk = (v: J, c: RustMapConsts = RUST_MAP, free = false, balls = false, mov = false, layers = 0, layered = false) => Array.isArray(v) && v.every((o) => isObj(o) && (droppedObj(o, layers, c) || (((typeof o.kind === 'string' && c.playedObj.includes(o.kind)) || flatItemOk(o, c) || (free && (freeObjOk(o, c) || o.kind === 'band')) || (balls && o.kind === 'ball') || (typeof o.kind === 'string' && (RUST_GRAV_PIECE_OBJS.includes(o.kind) || o.kind === 'cannon')) || (mov && movOf(o))) && (layered || onGround(o)))));
/* a map's item pads */
const hasItemPads = (def: J) => isObj(def) && Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && o.kind === 'item');
/* rotations.rs playable_as's marks: mode pieces that are all boost pads */
/* rotations.rs playable_as mark_ok: on a capture the flag or neutral flag map also extra life pieces and the mini-games'
   pieces (nothing reads those there), fd7449444; since rust-gaps-2 every MARK_KINDS kind on every map */
const RUST_FLAG_MARKS: readonly string[] = ['life', 'hill', 'ball', 'target', 'hoop', 'core', 'coin', 'pin', 'pad', 'serve', 'puck', 'field'];
const markKind = (m: J) => isObj(m) && typeof m.k === 'string' && RUST_MARK_KINDS.includes(m.k);
const marksOk = (v: J) => Array.isArray(v) && v.every(markKind);
/* goal.rs goal_on: Reach the goal (MapDef.goal) on a capture the flag or neutral flag map */
const rustGoalOn = (def: J) => isObj(def) && truthy(def.goal) && (def.mode === 'ctf' || def.mode === 'nf');

/* contraptions.rs has_props: any crate (a non-empty contraptions list), anvil, movable block or movable drawn shape */
const movOf = (o: J) => isObj(o) && (o.kind === 'anvil' || (o.kind === 'block' && isObj(o.params) && truthy(o.params.mov)));
/* (and a movable drawn shape on any layer, movable.ts hasMovables: rs-lprops; a layer's alone was missed before) */
const movDrawnOf = (def: Record<string, J>) => [def.drawn, ...(Array.isArray(def.layers) ? def.layers.map((L) => (isObj(L) ? L.drawn : undefined)) : [])].some((l) => Array.isArray(l) && l.some((n) => isObj(n) && truthy(n.mov)));
const rustHasProps = (def: J) => isObj(def) && ((Array.isArray(def.contraptions) && def.contraptions.length > 0) || (Array.isArray(def.objects) && def.objects.some(movOf)) || movDrawnOf(def));
const fin = (v: J) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const matCode = (v: J, c: RustMapConsts) => (typeof v === 'string' ? c.ctMats.indexOf(v) + 1 : 0);
/* ctread.rs fam_of: a contraption kind's family */
type CtFam = 'motor' | 'hinge' | 'slide' | 'free' | 'bridge' | 'glass' | 'drop' | 'launch';
const ctFam = (k: string): CtFam => (k === 'spinner' || k === 'pendulum' ? 'motor' : k === 'turnstile' || k === 'seesaw' || k === 'flap' || k === 'catapult' ? 'hinge' : k === 'slider' || k === 'tramp' ? 'slide' : k === 'crate' ? 'free' : k === 'bridge' ? 'bridge' : k === 'glass' ? 'glass' : k === 'dropper' ? 'drop' : 'launch');
/* ctread.rs clean_body: the kind of body kept (a CAD body only with a node cleanCad keeps), null for none */
const bodyK = (v: J): string | null => (!isObj(v) ? null : v.k === 'bar' || v.k === 'cross' || v.k === 'disc' || v.k === 'arm' || v.k === 'gear' ? v.k : v.k === 'cad' && cleanCad(v.node, () => undefined) ? 'cad' : null);
const isInt = (v: J) => typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v);
const snap64 = (v: number) => Math.round(v * 64) / 64;
/* one contraption as ctread.rs clean keeps it, what the gate reads of it: its kind, family, body kind, material, layer
   and whether a setting is read in a way the Rust room doesn't follow (odd: an anvil's truthy layer; a seesaw tilt that
   is a list or object and a wired act named after an Object.prototype key are followed since rs-layers4, edge: they
   need custom-props-edges) */
interface CtRead { kind: string; fam: CtFam; body: string | null; mat: number; layer: number; odd: boolean; edge?: boolean }
/* contraptions.rs read_contraptions (ctread.rs clean, movable_props): the props it would read, or null where it reads
   none (an anvil or movable block without a finite place and angle, or with a size that isn't a number; a movable
   drawn shape) */
function ctRead(def: Record<string, J>, c: RustMapConsts): { list: CtRead[]; over: number; movDrawn: number } | null {
  const objs = Array.isArray(def.objects) ? def.objects : [];
  /* (movable_props: movablesOf's blocks and anvils, each found by its id as the Rust room finds it, the first with that id) */
  const any = movDrawnOf(def) || objs.some(movOf);
  const mv: CtRead[] = [];
  let over = 0, movDrawn = 0;
  if (any && Array.isArray(def.tiles)) {
    let m: { drawn: unknown[]; objs: J[]; over: number };
    try {
      m = movablesOf({ ...def, drawn: Array.isArray(def.drawn) ? def.drawn : undefined, layers: Array.isArray(def.layers) ? def.layers.map((L) => (isObj(L) ? { ...L, drawn: Array.isArray(L.drawn) ? L.drawn : undefined } : {})) : undefined, objects: objs } as never) as never;
    } catch {
      return null;
    }
    /* (movable drawn shapes, 7a4ae0760: each a crate with its shape for a body; one cleanCad doesn't keep is read as
       none. One whose closed area is nil is left out there; counted here, it asks custom-props of a build at most) */
    for (const [l, i] of m.drawn as [number, number][]) {
      const list = l === 0 ? def.drawn : isObj((def.layers as J[])[l - 1]) ? ((def.layers as J[])[l - 1] as Record<string, J>).drawn : undefined;
      const n = Array.isArray(list) ? list[i] : undefined;
      if (!cleanCad(n, () => undefined)) return null;
      mv.push({ kind: 'crate', fam: 'free', body: 'cad', mat: isObj(n) ? matCode(n.mat, c) : 0, layer: l, odd: false });
    }
    movDrawn = m.drawn.length;
    over = m.over;
    const key = (x: J) => JSON.stringify(x ?? null);
    for (const id of m.objs) {
      const o = objs.find((q) => key(isObj(q) ? q.id : null) === key(id));
      if (o === undefined) continue;
      /* (a list entry that isn't an object has no id, so a block without one can find it: no place, refused) */
      if (!isObj(o)) return null;
      if (fin(o.x) === null || fin(o.y) === null || fin(o.angle) === null) return null;
      if (!(o.w === undefined || o.w === null || fin(o.w) !== null) || !(o.h === undefined || o.h === null || fin(o.h) !== null)) return null;
      /* (an anvil: a CAD body of solid metal, its truthy layer not followed; a block: a box of its own material) */
      /* (its layer: a whole one of the map's, at most MAX_LAYERS - 1; any other truthy one isn't followed: ctlayers.rs
         obj_layer, ffba98d16) */
      const nl = Math.min(Array.isArray(def.layers) ? def.layers.length : 0, c.maxLayers - 1);
      const ol = truthy(o.layer) ? (typeof o.layer === 'number' && Number.isInteger(o.layer) && o.layer >= 1 && o.layer <= nl ? o.layer : -1) : 0;
      const [layer, odd] = ol < 0 ? [0, true] : [ol, false];
      if (o.kind === 'anvil') mv.push({ kind: 'crate', fam: 'free', body: 'cad', mat: 6, layer, odd });
      else mv.push({ kind: 'crate', fam: 'free', body: 'bar', mat: matCode(isObj(o.params) ? o.params.mat : undefined, c), layer, odd });
    }
  }
  const list: CtRead[] = [];
  if (Array.isArray(def.contraptions) && def.contraptions.length) {
    const rows = Array.isArray(def.tiles) ? def.tiles : [];
    const w = Math.max(0, ...rows.map((r) => (typeof r === 'string' ? r.length : 0))), h = rows.length;
    const layers = Array.isArray(def.layers) ? def.layers.length : 0;
    const big = def.author === 'TagBalls' && def.id === 'mini-alley' ? 80 : 0;
    let props = 0;
    for (const o of def.contraptions) {
      if (list.length >= Math.max(c.ctMax, big)) break;
      if (!isObj(o) || typeof o.kind !== 'string' || !c.ctKinds.includes(o.kind)) continue;
      const x = fin(o.x), y = fin(o.y);
      if (x === null || y === null || x < 0 || y < 0 || x > w || y > h) continue;
      const fam = ctFam(o.kind);
      let segs: number | null = null;
      if (fam === 'bridge') {
        const ex = fin(o.ex), ey = fin(o.ey);
        if (ex === null || ey === null || ex < 0 || ey < 0 || ex > w || ey > h) continue;
        if (Math.hypot(snap64(ex) - snap64(x), snap64(ey) - snap64(y)) < 1) continue;
        segs = fin(o.segs) === null ? null : Math.round(Math.max(3, Math.min(12, o.segs as number)));
      }
      /* (prop_count: the dynamic bodies it adds, kept to CT_PROPS) */
      const n = fam === 'hinge' || fam === 'slide' || fam === 'free' || fam === 'drop' ? 1 : fam === 'launch' ? 3 : fam === 'bridge' ? (segs ?? 8) : 0;
      if (n > 0 && props + n > Math.max(c.ctProps, big)) continue;
      props += n;
      /* (ctread.rs: a see-saw's tilt read by Number() through a list's text, an act named after an Object.prototype key
         kept, its motor still: rs-layers4) */
      let edge = o.kind === 'seesaw' && (Array.isArray(o.tilt) || isObj(o.tilt));
      if ((fam === 'motor' || fam === 'drop' || fam === 'launch') && Array.isArray(o.wire) && isInt(o.wire[0]) && isInt(o.wire[1])) {
        const bx = o.wire[0] as number, by = o.wire[1] as number;
        if (bx >= 0 && by >= 0 && bx < w && by < h) edge ||= typeof o.act === 'string' && c.protoNames.includes(o.act);
      }
      const layer = isInt(o.layer) && (o.layer as number) > 0 && (o.layer as number) <= layers ? (o.layer as number) : 0;
      list.push({ kind: o.kind, fam, body: fam === 'bridge' ? null : bodyK(o.body), mat: matCode(o.mat, c), layer, odd: false, edge });
    }
  }
  return { list: [...list, ...mv], over, movDrawn };
}
/* contraptions.rs played: one contraption it plays: on the ground, nothing odd; a crate of any body, a glass pane of a
   bar, cross, disc or arm (its own or the default bar), every motor, hinge, slide, rope bridge and anvil dropper; not a
   launcher. Any material */
/* (on any floor of a multi-layer map since ffba98d16) */
const ctPlayed = (x: CtRead) => !x.odd && (x.fam === 'free' ? x.kind === 'crate' : x.fam === 'glass' ? x.body === null || ['bar', 'cross', 'disc', 'arm'].includes(x.body) : true);
/* contraptions.rs map_ok: a map whose props it plays: none, or only ones it plays (past MOVABLE_MAX the rest stay walls,
   on a server naming custom-movables-over: rustCtFeats), on any floor of a top-down or gravity map, beside every tile
   and free object (one floor since f9deff976, a multi-layer map since rs-lprops). `_allow` (map_ok_with's tiles let
   through on a mini-game's own map) is moot now */
function rustPropsMapOk(def: J, c: RustMapConsts = RUST_MAP, _allow = ''): boolean {
  if (!isObj(def)) return false;
  if (!rustHasProps(def)) return true;
  const r = ctRead(def, c);
  if (!r) return false;
  /* (a multi-layer map's props on its floors since ffba98d16, a gravity map's since 97811f95d; a layers field that isn't
     a list stays out) */
  if (!Array.isArray(def.layers) && def.layers !== undefined && def.layers !== null) return false;
  return r.list.every(ctPlayed);
}
/* contraptions.rs has_glass, has_motors, has_hinges, has_props_more: which of its later feats a map's props need */
function rustCtFeats(def: J, c: RustMapConsts = RUST_MAP): string[] {
  if (!isObj(def) || !rustHasProps(def)) return [];
  const r = ctRead(def, c);
  const l = r?.list ?? [];
  const out: string[] = [];
  /* (has_launchers, has_movable_shapes: 7a4ae0760) */
  if (l.some((x) => x.kind === 'launcher')) out.push(RUST_FEAT_LAUNCHERS);
  if ((r?.movDrawn ?? 0) > 0) out.push(RUST_FEAT_MOVABLES);
  /* (movables past MOVABLE_MAX, kept as walls: rs-egg) */
  if ((r?.over ?? 0) > 0) out.push(RUST_FEAT_MOVABLES_OVER);
  /* (a see-saw's tilt as a list or object, an act named after an Object.prototype key: rs-layers4) */
  if (l.some((x) => x.edge)) out.push(RUST_FEAT_PROPS_EDGES);
  if (l.some((x) => x.kind === 'glass')) out.push(RUST_FEAT_GLASS);
  if (l.some((x) => x.fam === 'motor')) out.push(RUST_FEAT_MOTORS);
  if (l.some((x) => x.fam === 'hinge' || x.fam === 'slide' || x.fam === 'bridge' || x.fam === 'drop')) out.push(RUST_FEAT_HINGES);
  /* (a crate whose body isn't a plain box, a sticky or slick prop, an anvil) */
  if (l.some((x) => (x.kind === 'crate' && x.body !== null && x.body !== 'bar') || x.mat === 3 || x.mat === 4)) out.push(RUST_FEAT_PROPS);
  return out;
}

/* layers.rs layered: a map with layers (a non-empty list) */
const rustLayered = (def: J) => isObj(def) && Array.isArray(def.layers) && def.layers.length > 0;
/* layers.rs width_of (UTF-16 units, as JavaScript's length) and fit_rows (map.ts fitLayerRows: a layer's rows at the
   ground's size, the first w characters kept, missing ones and missing rows wall) */
const widthOf = (def: Record<string, J>) => (Array.isArray(def.tiles) ? Math.max(0, ...def.tiles.map((r) => (typeof r === 'string' ? r.length : 0))) : 0);
const fitRows = (tiles: J, w: number, h: number) => {
  const rows = Array.isArray(tiles) ? tiles : [];
  return Array.from({ length: h }, (_, y) => {
    const r = typeof rows[y] === 'string' ? chars(rows[y] as string).slice(0, w).join('') : '';
    const n = chars(r).length;
    return n < w ? r + '#'.repeat(w - n) : r;
  });
};
/* layers.rs playable: a multi-layer map's layers it plays: capture the flag or neutral flag, top-down, at most
   MAX_LAYERS - 1 layers, each a floor or a plane with only LAYER_KEYS set (drawn walls too) and LAYER_TILES (its rows
   fitted to the ground), the ground's rows LAYER_TILES, the map's own fields only MAP_KEYS, no movable drawn shape */
function rustLayersPlayable(def: J, c: RustMapConsts = RUST_MAP): boolean {
  if (!isObj(def) || !Array.isArray(def.layers)) return false;
  const ls = def.layers;
  /* (and Hangout since d1acdf7a4, custom-layer-hang; Knockout since ba09fbf59, custom-layer-knock; Infection and Light
     trails since b3797c94a and b34827f66, custom-layer-infect and custom-layer-trails: rustMapFeats) */
  /* (races since 420b4e0da, custom-layer-race; Eggball, Frisbee and Rally, layers.rs BALL_MODES, since e21e92bc2,
     custom-layer-balls-modes) */
  /* (and a mini-game of LAYER_MINIS since 5cb63643a, custom-layer-minis) */
  if (!ls.length || ls.length > c.maxLayers - 1 || !(['ctf', 'nf', 'hang', 'knock', 'infect', 'trails', 'race', 'mini'].includes(def.mode as string) || RUST_LAYER_BALL_MODES.includes(def.mode as string))) return false;
  if (def.mode === 'mini' && !(typeof def.mini === 'string' && RUST_LAYER_MINIS.includes(def.mini))) return false;
  /* (a side-view gravity map's layers since 815f006ec, custom-layer-gravity: only GRAV_LAYER_TILES, the modes
     GRAV_LAYER_MODES and the gravity map's own settings; its free objects, drawn walls and wall pieces as a top-down
     layered map's since custom-layer-grav-objects) */
  const grav = rustMapGravity(def) > 0;
  const gt = new Set(chars(gravLayerTiles()));
  const lt = new Set(chars(c.layerTiles));
  const okTile = (ch: string) => lt.has(ch) && (!grav || gt.has(ch));
  /* (and a gravity game's mini-game, custom-layer-grav-minis) */
  const gravMini = def.mode === 'mini' && typeof def.mini === 'string' && RUST_GRAV_LAYER_MINIS.includes(def.mini);
  /* (rs-layers4: and Reach the goal there, custom-layer-grav-objects) */
  if (grav && !(RUST_GRAV_LAYER_MODES.includes(def.mode as string) || gravMini)) return false;
  /* (and a map script it plays, custom-layer-script) */
  const keyOk = (k: string, v: J) => empty(v) || (k === 'script' && rustScriptOk(v, c)) || (c.mapKeys.includes(k) && !(grav && k === 'tilt')) || (grav && RUST_GRAV_MAP_KEYS.includes(k));
  if (Object.entries(def).some(([k, v]) => !keyOk(k, v))) return false;
  if (!rustDrawnOk(def)) return false;
  /* (free objects on any layer: obj_ok's, 8ea7ea35c) */
  if (Array.isArray(def.objects) && !def.objects.every((o) => rustLayerObjOk(o, c))) return false;
  const tilesOk = (rows: J) => Array.isArray(rows) && rows.every((x) => typeof x === 'string' && chars(x).every(okTile));
  if (!tilesOk(def.tiles)) return false;
  const h = Array.isArray(def.tiles) ? def.tiles.length : 0;
  const w = widthOf(def);
  return ls.every((lay) => {
    if (!isObj(lay)) return false;
    const keysOk = Object.entries(lay).every(([k, v]) => c.layerKeys.includes(k) || k === 'drawn' || empty(v));
    const kindOk = lay.kind === 'floor' || lay.kind === 'plane';
    /* (layers.rs PIT_GROUND: a ball pit only on the ground's rows, 377bcb8c6) */
    return keysOk && kindOk && fitRows(lay.tiles, w, h).every((r) => chars(r).every((ch) => okTile(ch) && ch !== '°'));
  });
}
/* layers.rs obj_ok: a free object a layered map may hold on any of its layers: a kind freeobjs.rs plays (conveyor strips
   since 7d96cc8e0, black and white holes since 66cc2b892), the hazards' objects (traps.rs TRAP_OBJ_KINDS, 7d47b26be), an
   elastic band (9bec4767a), a map ball (0d01f1dac), or an item pad of a kind
   items.rs plays (rotations.rs objects_ok takes the band on a layered map since 45084ce99) */
/* (0d8495e0d: Hover and Tilt pads, tilt switches and kickers too, custom-layer-items; 13efb26e0: free springs, fans, low
   gravity and flip zones, rails and cannons, each on its layer, custom-layer-pieces) */
const rustLayerObjOk = (o: J, c: RustMapConsts = RUST_MAP) => isObj(o) && ((typeof o.kind === 'string' && c.playedObj.includes(o.kind)) || movOf(o) || freeObjOk(o, c) || o.kind === 'band' || o.kind === 'ball' || flatItemOk(o, c) || (typeof o.kind === 'string' && (RUST_PIECE_OBJS.includes(o.kind) || o.kind === 'cannon')));
/* layers.rs pu_ok: a powerup a layered map's game can give */
/* (and a gravity map's own powerups on a gravity map with layers: custom-layer-gravity) */
const rustLayerPuOk = (def: J, k: string, c: RustMapConsts = RUST_MAP) => !rustLayered(def) || c.layerPu.includes(k) || (rustMapGravity(def) > 0 && c.gravityPu.includes(k));

/* rotations.rs playable_as: a map of one of `modes` on the ground (no gravity unless open, no layers), only the tiles it
   plays (plus `extra`), and no field that changes play beyond the ones it reads (plus `keys`; a map script it plays) */
function rustPlayableAs(def: J, gravityOpen: boolean, modes: readonly string[], extra: string, keys: readonly string[], c: RustMapConsts = RUST_MAP): boolean {
  if (!isObj(def)) return false;
  /* (a gravity map: capture the flag or neutral flag only, and only once gravity is open; and since bea17659c Infection,
     Light trails, Eggball, Frisbee, Rally, races and Knockout) */
  if (rustMapGravity(def) > 0 && (!gravityOpen || !(typeof def.mode === 'string' && RUST_GRAVITY_MODES.includes(def.mode)))) return false;
  if (!(typeof def.mode === 'string' && modes.includes(def.mode)) || typeof def.id !== 'string' || !def.id) return false;
  /* (contraptions: crates and movable blocks, contraptions.rs map_ok) */
  /* (custom-layer-curling: Curling's bumper posts beside its stones, on a layered map too, contraptions.rs map_ok_with) */
  const props = rustHasProps(def) && rustPropsMapOk(def, c, def.mode === 'mini' && def.mini === 'curling' ? 'O' : '');
  /* (mode pieces: boost pads; on a capture the flag or neutral flag map also extra life pieces and the mini-games'
     pieces, fd7449444) */
  const flagMap = def.mode === 'ctf' || def.mode === 'nf';
  /* (Jumping: never on a gravity map, air.ts hopOn, so a gravity map's setting changes nothing, 6038efde2; on a capture
     the flag or neutral flag map, jump.rs, fd7449444; on every map since rust-gaps-2) */
  const gravJump = (k: string) => k === 'jump';
  /* (rust-gaps-2: fields only another mode reads: Race's lines, a goal off a flag map, Sumo off a Knockout map) */
  const inert = (k: string) => (k === 'race' && def.mode !== 'race') || (k === 'goal' && !flagMap) || (k === 'sumo' && def.mode !== 'knock');
  /* (rust-gaps-9: an arena with a ceiling on any top-down map; rust-gaps-10: a gravity map's too) */
  const shell = (k: string) => k === 'shell';
  /* (timed runs of the course kind on a capture the flag or neutral flag map: runs.rs, fd7449444) */
  /* (rust-gaps-10: of the race kind on a Race map, which only World reads, runs.ts raceRecordsAllowed) */
  const timed = (k: string, v: J) => k === 'timedRuns' && isObj(v) && ((flagMap && v.kind === 'course') || (def.mode === 'race' && v.kind === 'race'));
  /* (rally-small: Rally (small ball)'s ball on a Rally map, rotations.rs playable_as) */
  const rallyBall = (k: string, v: J) => k === 'rallyBall' && def.mode === 'rally' && v === 'small';
  /* (grav-jumps and pad-instant: rotations.rs playable_as opts; any other value keeps the map out) */
  const opts = (k: string, v: J) => (k === 'jumps' && Number.isInteger(v) && (v as number) >= -1 && (v as number) <= 5) || (k === 'padInstant' && v === true) || (k === 'portalRoute' && rustPortalRouteOk(def));
  for (const [k, v] of Object.entries(def)) if (!opts(k, v) && !gravJump(k) && !inert(k) && !shell(k) && !timed(k, v) && !rallyBall(k, v) && !c.keys.includes(k) && !c.looks.includes(k) && !keys.includes(k) && !(k === 'script' && rustScriptOk(v, c)) && !(k === 'drawn' && rustDrawnOk(def)) && !(k === 'marks' && marksOk(v)) && !(k === 'layers' && rustLayersPlayable(def, c)) && !(k === 'contraptions' && props) && !(k === 'objects' && rustMapGravity(def) <= 0 && rustObjectsOk(v, c, freeHere(def), ballsHere(def), props, rustLayered(def), nLayers(def))) && !(k === 'objects' && rustMapGravity(def) > 0 && rustGravObjectsOk(v, c, freeHere(def), ballsHere(def), props, nLayers(def), rustLayered(def))) && !empty(v)) return false;
  /* (a portal pair, one-way trip or link naming another layer) */
  const layered = (x: J) => Array.isArray(x) && x.length > 2 && x[2] !== null && x[2] !== undefined && x[2] !== 0;
  const pairs = (k: string) => Array.isArray(def[k]) && (def[k] as J[]).some((p) => Array.isArray(p) && p.some(layered));
  const links = Array.isArray(def.links) && def.links.some((x) => isObj(x) && (layered(x.button) || (Array.isArray(x.targets) && x.targets.some(layered))));
  /* (refused only on a map with one layer: a multi-layer map's links and portals may name its layers) */
  const multi = rustLayered(def);
  if (!multi && (pairs('portals') || pairs('oneWay') || links)) return false;
  const rows = def.tiles;
  if (!Array.isArray(rows) || !rows.length) return false;
  /* (MapDef.gravity: none, false, or a number from 0 to 30) */
  const g = def.gravity;
  if (!(g === undefined || g === null || g === false || (typeof g === 'number' && g >= 0 && g <= 30))) return false;
  /* (MapDef.gravityStyle: Nimble and Box movement are played, boxy.rs 4f931c157) */
  if (def.gravityStyle !== undefined && def.gravityStyle !== null && def.gravityStyle !== 'nimble' && def.gravityStyle !== 'box') return false;
  const tiles = new Set(chars(multi ? c.layerTiles : rustMapGravity(def) > 0 ? c.gravTiles : c.tiles));
  const more = new Set(chars(extra));
  const w = typeof rows[0] === 'string' ? chars(rows[0]).length : 0;
  return w > 0 && rows.every((r) => typeof r === 'string' && chars(r).length === w && chars(r).every((ch) => tiles.has(ch) || more.has(ch)));
}
/* rotations.rs playable: a capture the flag or neutral flag map it plays */
function rustPlayable(def: J, c: RustMapConsts = RUST_MAP): boolean {
  return isObj(def) && typeof def.mode === 'string' && c.playModes.includes(def.mode) && rustPlayableAs(def, c.gravityOpen, c.playModes, '', [], c);
}
/* rotations.rs mini_map_ok: a map of a mini-game it plays (mini.rs), mode mini: a user's map of any id (user_mini_ok,
   e31063b63, custom-user-minis: rustMapFeats), else a built-in one (builtin_mini_ok: its id "mini-...", the game's own row) */
function rustMiniMapOk(def: J, c: RustMapConsts = RUST_MAP): boolean {
  if (!isObj(def) || typeof def.mini !== 'string') return false;
  const mm = Object.prototype.hasOwnProperty.call(c.miniMaps, def.mini) ? c.miniMaps[def.mini] : null;
  if (!mm || def.mode !== 'mini' || !c.miniGames.includes(def.mini)) return false;
  return rustMiniUserOk(def, c) || rustMiniBuiltinOk(def, c);
}
/* rotations.rs own_row_ok: only the MapDef fields and tiles of the game's own row (MINI_MAPS), and the looks */
function miniOwnRowOk(def: Record<string, J>, mm: { extra: readonly string[]; tiles: string }, c: RustMapConsts): boolean {
  const base = ['id', 'name', 'author', 'mode', 'description', 'tiles', 'mini'];
  for (const [k, v] of Object.entries(def)) if (!base.includes(k) && !c.looks.includes(k) && !mm.extra.includes(k) && !empty(v)) return false;
  /* (crates: only the ones contraptions.rs plays, mini7.rs; bumper posts kick them as any body, Curling's Sheet) */
  if (rustHasProps(def) && !rustPropsMapOk(def, c, 'O')) return false;
  const rows = def.tiles;
  if (!Array.isArray(rows) || !rows.length) return false;
  const tiles = new Set(chars(mm.tiles));
  const w = typeof rows[0] === 'string' ? chars(rows[0]).length : 0;
  return w > 0 && rows.every((r) => typeof r === 'string' && chars(r).length === w && chars(r).every((ch) => tiles.has(ch)));
}
/* rotations.rs builtin_mini_ok: a built-in map (id "mini-...") of the game's own row (before e31063b63 the only one) */
function rustMiniBuiltinOk(def: J, c: RustMapConsts = RUST_MAP): boolean {
  if (!isObj(def) || typeof def.mini !== 'string' || def.mode !== 'mini' || !c.miniGames.includes(def.mini)) return false;
  const mm = Object.prototype.hasOwnProperty.call(c.miniMaps, def.mini) ? c.miniMaps[def.mini] : null;
  if (!mm || typeof def.id !== 'string' || !def.id.startsWith('mini-')) return false;
  return miniOwnRowOk(def, mm, c);
}
/* rotations.rs mini_keys (8991f075c): the game's own row less MINI_CHECKED, and mini */
const miniKeys = (extra: readonly string[]) => [...extra.filter((k) => !RUST_MINI_CHECKED.includes(k)), 'mini'];
/* rotations.rs user_mini_ok (e31063b63): a mini-game's map of any id, as any other mode's map (playable_as with the game's
   own tiles and fields beside every map's), but a gravity map only for a gravity game (its row has `gravity`); no script,
   drawn walls or ceiling but the game's own; Boostball and Skate rink under their ceiling: the map keys, their tiles and
   MINI_SHELL_TILES, no free objects; Dungeon and Boss fight their own row only, with their own kind of free object */
function rustMiniUserOk(def: J, c: RustMapConsts = RUST_MAP): boolean {
  if (!isObj(def) || typeof def.mini !== 'string' || def.mode !== 'mini' || !c.miniGames.includes(def.mini)) return false;
  const mm = Object.prototype.hasOwnProperty.call(c.miniMaps, def.mini) ? c.miniMaps[def.mini] : null;
  if (!mm) return false;
  const set = (k: string) => def[k] !== undefined && def[k] !== null && !empty(def[k]);
  if (rustMapGravity(def) > 0 && !mm.extra.includes('gravity')) return false;
  if (mm.extra.includes('shell')) {
    /* (custom-layer-shell: on a multi-layer map too, the ground's and every layer's tiles those and the stairs; the layers
       as layers.rs playable reads them) */
    const multi = rustLayered(def);
    const ok = new Set(chars(mm.tiles + RUST_MINI_SHELL_TILES + (def.mini === 'skate' ? RUST_SKATE_SHELL_TILES : '') + (multi ? RUST_STAIR_TILES : '')));
    const rows = (v: J) => Array.isArray(v) && v.every((r) => typeof r === 'string' && chars(r).every((ch) => ok.has(ch)));
    const rowsOk = rows(def.tiles) && (!multi || (Array.isArray(def.layers) && def.layers.every((l) => isObj(l) && rows(l.tiles))));
    if (!rowsOk || (Array.isArray(def.objects) && def.objects.length > 0) || set('script') || set('drawn')) return false;
    return rustPlayableAs(def, c.gravityOpen, ['mini'], mm.tiles, miniKeys(mm.extra), c);
  }
  const own = Object.prototype.hasOwnProperty.call(RUST_MINI_OWN_ROW, def.mini) ? RUST_MINI_OWN_ROW[def.mini] : null;
  if (own) {
    /* (custom-layer-dungeon, custom-layer-bossfight: on a multi-layer map every layer's tiles its own row's and the stairs,
       its own kind of object on any layer, the layers as layers.rs playable reads them) */
    if (rustLayered(def)) {
      if (!RUST_DG_LAYERS.includes(def.mini)) return false;
      const t = new Set(chars(mm.tiles + RUST_STAIR_TILES));
      const rowsOk = Array.isArray(def.layers) && def.layers.every((l) => isObj(l) && Array.isArray(l.tiles) && l.tiles.every((r) => typeof r === 'string' && chars(r).every((ch) => t.has(ch))));
      const objsOk = !Array.isArray(def.objects) || def.objects.every((o) => isObj(o) && o.kind === own);
      return objsOk && rowsOk && rustLayersPlayable(def, c) && miniOwnRowOk(def, { extra: [...mm.extra, 'layers'], tiles: mm.tiles + RUST_STAIR_TILES }, c);
    }
    const objsOk = !Array.isArray(def.objects) || def.objects.every((o) => isObj(o) && o.kind === own && onGround(o));
    return objsOk && miniOwnRowOk(def, mm, c);
  }
  /* (rs-pieces-1: an arena with a ceiling over any game's map but RUST_MINI_SHELL_OUT's) */
  if (set('script') || set('drawn') || (set('shell') && RUST_MINI_SHELL_OUT.includes(def.mini))) return false;
  return rustPlayableAs(def, c.gravityOpen, ['mini'], mm.tiles, miniKeys(mm.extra), c);
}
/* rotations.rs fun_map_ok: a Race map's free objects are elastic bands on the ground only, and its rows only TILES */
/* (custom-layer-race-objects: on a Race map of layers each on any of its layers) */
function rustFunMapOk(def: J, c: RustMapConsts = RUST_MAP): boolean {
  if (!isObj(def) || def.mode !== 'race') return true;
  /* (rust-gaps-1 and -3: every free kind a map of one floor plays, map balls, and props where contraptions.rs plays them) */
  const props = rustHasProps(def) && rustPropsMapOk(def, c);
  const objs = (ok: (v: J) => boolean) => !Array.isArray(def.objects) || ok(def.objects);
  if (rustMapGravity(def) > 0) {
    const gt = new Set(chars(c.gravTiles));
    return objs((v) => rustGravObjectsOk(v, c, true, true, props, nLayers(def), rustLayered(def))) && Array.isArray(def.tiles) && def.tiles.every((r) => typeof r === 'string' && chars(r).every((ch) => gt.has(ch)));
  }
  const tiles = new Set(chars(c.tiles));
  return objs((v) => rustObjectsOk(v, c, true, true, props, rustLayered(def), nLayers(def))) && Array.isArray(def.tiles) && def.tiles.every((r) => typeof r === 'string' && chars(r).every((ch) => tiles.has(ch)));
}
/* rotations.rs mode_playable: the other modes it plays people only, on the ground: Eggball and Frisbee (the egg's tile
   e), Rally, Infection, Light trails, Race (its lines, every spawn's radius only, bands only) */
function rustModePlayable(def: J, c: RustMapConsts = RUST_MAP): boolean {
  if (!isObj(def)) return false;
  /* (Reach the goal on a capture the flag or neutral flag map, top-down or gravity, its marks only goals and coins) */
  if (rustGoalOn(def)) {
    /* (rust-gaps-2: every MARK_KINDS kind, and a team) */
    const markOk = (mk: J) => markKind(mk) && isObj(mk) && typeof mk.x === 'number' && typeof mk.y === 'number' && Object.keys(mk).every((k) => ['k', 'x', 'y', 'w', 'h', 'team'].includes(k));
    const marksOk = Array.isArray(def.marks) ? def.marks.every(markOk) : def.marks === undefined || def.marks === null;
    return marksOk && isObj(def.goal) && rustPlayableAs(def, c.gravityOpen, c.playModes, '', ['goal', 'marks'], c);
  }
  const m = def.mode;
  /* (each on a gravity map too since bea17659c, people only there) */
  if (m === 'egg' || m === 'disc') return rustPlayableAs(def, c.gravityOpen, [m], 'e', [], c);
  if (m === 'infect' || m === 'trails') return rustPlayableAs(def, c.gravityOpen, [m], '', [], c);
  /* (Rally's big ball: Q, a gravity map's too) */
  if (m === 'rally') return rustPlayableAs(def, c.gravityOpen, [m], 'Q', [], c);
  /* (Knockout, f7cfb6911: its sumo field too) */
  if (m === 'knock') return rustPlayableAs(def, c.gravityOpen, ['knock'], '', ['sumo'], c);
  /* (Hangout, f9675e736: an arena with a ceiling and Jump too) */
  if (m === 'hang') return rustPlayableAs(def, c.gravityOpen, ['hang'], '', ['shell', 'jump'], c);
  /* (its spawns' weights too since rust-gaps-2) */
  if (m === 'race') {
    return isObj(def.race) && Array.isArray(def.race.lines) && rustFunMapOk(def, c) && rustPlayableAs(def, c.gravityOpen, ['race'], '', ['race', 'spawnAll', 'objects'], c);
  }
  return false;
}
/* peopleonly.rs: a map of a mode it plays people only (a mini-game's too), and whether a custom game on it would have
   bots on (the map's own game decides when it has one: bots unless it says false; else the game's own) */
/* modebrain.rs brain_mode_map: a mode the bot brain plays (Keep-away, Freeze tag, Hot potato and brainx.rs's as
   mini-games; Infection, Light trails, races) on a flat map of one layer (abilities too since 325a3775a) */
function rustBrainModeMap(m: J, c: RustMapConsts = RUST_MAP): boolean {
  if (!isObj(m)) return false;
  /* (modeBrain.ts modeName: a Reach the goal map is 'goal') */
  const name = rustGoalOn(m) ? 'goal' : m.mode === 'mini' ? (typeof m.mini === 'string' ? m.mini : '') : typeof m.mode === 'string' ? m.mode : '';
  const gravity = (typeof m.gravity === 'number' && m.gravity !== 0) || m.gravity === true;
  const layers = Array.isArray(m.layers) && m.layers.length > 0;
  /* (on a gravity map too, a map mode of GRAV_BLOCK_MODES, not a mini-game: f668c4803) */
  const mini = m.mode === 'mini';
  const gravOk = !gravity || (!mini && c.gravBlockModes.includes(name));
  /* (and a mini-game of GRAV_BLOCK_MINIS on a gravity map: Boss fight, d8dbaf10c) */
  /* (a top-down multi-layer map's too since 923cb248e: gravity and layers only Boss fight's block, rs-layers5) */
  const gravBlock = gravity && mini && c.gravBlockMinis.includes(name);
  return ((c.brainModes.includes(name) && gravOk) || gravBlock) && !(layers && gravity && !gravBlock);
}
/* (a side-view gravity map too: its bots aren't in the brain; unless the brain plays the map's mode) */
/* (and a Reach the goal map: its bots aren't in the brain) */
/* gravbrain.rs grav_brain_map: a gravity map of capture the flag or neutral flag on one layer, not a Reach the goal map:
   the brain plays its bots (3779fd3ae) */
const rustGravBrainMap = (m: J) => isObj(m) && rustMapGravity(m) > 0 && (m.mode === 'ctf' || m.mode === 'nf') && (!(Array.isArray(m.layers) && m.layers.length > 0) || rustLayersPlayable(m)) && !rustGoalOn(m);
/* (tsoff-7: and with layers it plays, custom-lgrav-bots) */
const rustGravGoalBots = (m: J) => isObj(m) && rustMapGravity(m) > 0 && rustGoalOn(m) && (!(Array.isArray(m.layers) && m.layers.length > 0) || rustLayersPlayable(m));
/* gravbrain.rs grav_mini_bots: a mini-game of GRAV_MINIS on a gravity map of one layer: its bots from the brain with the
   gravity block, playing badly (b2b9b00dc) */
/* (tsoff-7: and with layers it plays, custom-lgrav-bots) */
const rustGravMiniBots = (m: J, c: RustMapConsts = RUST_MAP) => isObj(m) && rustMapGravity(m) > 0 && m.mode === 'mini' && typeof m.mini === 'string' && c.gravMinis.includes(m.mini) && (!(Array.isArray(m.layers) && m.layers.length > 0) || rustLayersPlayable(m, c));
/* peopleonly.rs props_bots: a top-down capture the flag or neutral flag map, whose crates' bots come from the brain
   (8671d1fa5: its copy keeps the props where the map puts them) */
/* (tsoff-7: and a gravity map of GRAV_MODES, with layers too: peopleonly.rs props_bots grav_mode_bots, custom-lgrav-bots) */
const rustPropsBots = (m: J) => isObj(m) && (((m.mode === 'ctf' || m.mode === 'nf') && rustMapGravity(m) === 0) || rustEggBots(m) || rustHangBots(m) || rustGravBrainMap(m) || rustGravGoalBots(m) || rustGravMiniBots(m) || rustFlatGravMini(m) || rustGravModeBots(m));
/* gravbrain.rs flat_grav_mini (rust-gaps-5, 0340e189f): a gravity mini-game's map (GRAV_MINIS) with its gravity taken
   off, one layer: its bots from the brain, playing badly (not Boss fight) */
/* (tsoff-7: and with layers it plays, custom-lgrav-bots) */
const rustFlatGravMini = (m: J, c: RustMapConsts = RUST_MAP) => isObj(m) && rustMapGravity(m) === 0 && m.mode === 'mini' && typeof m.mini === 'string' && c.gravMinis.includes(m.mini) && (!(Array.isArray(m.layers) && m.layers.length > 0) || rustLayersPlayable(m, c));
/* peopleonly.rs hang_bots: a Hangout map, top-down (crates and layers too) or a gravity map of one layer: its bots from the
   brain (82ed9a516, custom-hang-bots); a gravity one of two layers stays people only */
const rustHangBots = (m: J, c: RustMapConsts = RUST_MAP) => isObj(m) && m.mode === 'hang' && (rustMapGravity(m) === 0 || rustGravModeBots(m, c));
/* peopleonly.rs egg_bots: an Eggball, Frisbee or Rally map on the ground without props: its bots from the brain
   (8671d1fa5) */
const rustEggBots = (m: J) => isObj(m) && (m.mode === 'egg' || m.mode === 'disc' || m.mode === 'rally') && (rustMapGravity(m) === 0 || rustGravModeBots(m));
/* gravbrain.rs grav_mode_bots: a gravity map of GRAV_MODES on one layer, not a goal map: its bots from the brain with the
   gravity block (f668c4803) */
/* gravbrain.rs grav_block_mini: a mini-game of GRAV_BLOCK_MINIS on a gravity map of one layer (d8dbaf10c), or with layers
   it plays (rs-layers5, custom-layer-grav-boss) */
const rustGravBlockMini = (m: J, c: RustMapConsts = RUST_MAP) => isObj(m) && rustMapGravity(m) > 0 && m.mode === 'mini' && typeof m.mini === 'string' && c.gravBlockMinis.includes(m.mini) && (!(Array.isArray(m.layers) && m.layers.length > 0) || rustLayersPlayable(m, c));
/* (a gravity map with layers it plays too since 815f006ec) */
const rustGravModeBots = (m: J, c: RustMapConsts = RUST_MAP) => isObj(m) && rustMapGravity(m) > 0 && typeof m.mode === 'string' && c.gravModes.includes(m.mode) && (!(Array.isArray(m.layers) && m.layers.length > 0) || rustLayersPlayable(m, c)) && !rustGoalOn(m);
/* (tsoff-7) the layered maps whose bots tb-rooms seats since custom-lgrav-bots (gravbrain.rs grav_goal_bots, grav_mini_bots,
   flat_grav_mini on layers layers.rs plays; peopleonly.rs props_bots grav_mode_bots): a build without it plays them people
   only */
const rustLgravBots = (m: J, c: RustMapConsts = RUST_MAP) => isObj(m) && Array.isArray(m.layers) && m.layers.length > 0 && (rustGravGoalBots(m) || rustGravMiniBots(m, c) || rustFlatGravMini(m, c) || (rustHasProps(m) && rustMapGravity(m) > 0 && rustGravModeBots(m, c)));
/* (and a multi-layer map: the bot brain plays one layer only) */
/* (crates and movable blocks first: people only but on a brain-played mini-game's map (f73aeab92) or a top-down flag
   map (8671d1fa5); then Eggball, Frisbee and Rally on the ground never; layered maps play with bots since 966b68e1e) */
const rustPeopleOnlyMap = (def: J, c: RustMapConsts = RUST_MAP) => {
  if (!isObj(def)) return false;
  /* (crates on a map whose mode the brain plays, or an Eggball, Frisbee or Rally map, take bots too: ada13717b) */
  if (rustHasProps(def) && !rustBrainModeMap(def, c) && !rustPropsBots(def)) return true;
  if (rustEggBots(def)) return false;
  /* (mini-builder: Builder run's bots play in the room, builder.rs) */
  if (def.mode === 'mini' && def.mini === 'builder' && rustMapGravity(def) > 0) return false;
  return (((typeof def.mode === 'string' && (c.peopleOnly.includes(def.mode) || def.mode === 'mini')) || rustMapGravity(def) > 0) && !rustBrainModeMap(def, c) && !rustGravBrainMap(def) && !rustGravGoalBots(def) && !rustGravMiniBots(def, c) && !rustGravModeBots(def, c) && !rustFlatGravMini(def, c)) || (rustGoalOn(def) && !rustBrainModeMap(def, c) && !rustGravGoalBots(def));
};
/* the row a people-only map's bots need: a gravity map's, else its mode's */
const botsRow = (def: J): string => {
  const d = def as { mode?: string; mini?: string };
  /* (Hangout's bots from the brain wherever hang_bots says, crates and gravity included: custom-hang-bots, 82ed9a516; a
     gravity Hangout map of two layers people only) */
  if (d.mode === 'hang') return rustHangBots(def) ? 'bots:hang' : 'bots:hang-people';
  /* (mini-builder: Builder run's bots play in the room on its gravity map, builder.rs) */
  if (d.mode === 'mini' && d.mini === 'builder' && rustMapGravity(def) > 0) return 'bots:mini:builder';
  /* (tsoff-7: a map of layers whose bots tb-rooms seats since custom-lgrav-bots: a gravity mini-game on or off its gravity,
     a gravity Reach the goal map, crates on a gravity map of another mode) */
  if (rustLgravBots(def)) return 'bots:lgrav';
  /* (rust-gaps-5: crates on a gravity flag or Reach the goal map of one layer, and a gravity mini-game's map with its
     gravity taken off: bots from the brain, custom-more-bots) */
  if (rustHasProps(def) && rustMapGravity(def) > 0 && (rustGravBrainMap(def) || rustGravGoalBots(def))) return 'bots:gravcrates';
  if (rustFlatGravMini(def)) return 'bots:mini-flatgrav';
  /* (54c5c4cf0: Boss fight on its map with the gravity taken off, its bots from the brain) */
  if (d.mode === 'mini' && d.mini === 'bossfight' && rustMapGravity(def) <= 0 && rustBrainModeMap(def)) return 'bots:mini-flatboss';
  /* (e31063b63: a gravity mini-game's map with props, its gravity on: bots from the brain) */
  if (rustHasProps(def) && rustGravMiniBots(def)) return 'bots:gravmini-props';
  /* (a gravity map's first: its capture the flag and neutral flag bots through the brain on brain-gravity, a gravity
     goal map's or another mode's on a gravity map people only; the brain plays goal maps on the flat only) */
  /* (a mini-game's crates come with its bots when the brain plays it, f73aeab92; a gravity goal map's bots on gravity-2) */
  const crates = rustHasProps(def) && !(d.mode === 'mini' && rustBrainModeMap(def));
  /* (a top-down flag map's crates on custom-crates-bots, another mode's people only, 8671d1fa5; the gravity mini-games
     before the gravity row, b2b9b00dc) */
  /* (a gravity map of another mode than the flag modes: people only, no row; bea17659c) */
  /* (crates on Eggball, Frisbee, Rally or a mode the brain plays: custom-eggcrates-bots, ada13717b; Boss fight's bots on
     its gravity map: d8dbaf10c) */
  const flagCrates = (d.mode === 'ctf' || d.mode === 'nf') && rustMapGravity(def) === 0;
  const eggCrates = rustEggBots(def) || rustBrainModeMap(def);
  return crates ? (flagCrates ? 'bots:crates' : eggCrates ? 'bots:eggcrates' : 'bots:crates-mode') : rustGravGoalBots(def) ? 'bots:gravgoal' : rustGravMiniBots(def) ? `bots:mini:${d.mini ?? ''}` : rustGravModeBots(def) ? 'bots:gravmode' : rustGravBlockMini(def) ? `bots:mini:${d.mini ?? ''}` : rustMapGravity(def) > 0 ? (d.mode === 'ctf' || d.mode === 'nf' ? 'bots:gravity' : 'bots:gravity-mode') : rustGoalOn(def) ? 'bots:goal' : d.mode === 'mini' ? (rustPeopleOnlyMap(def) ? 'bots:mini-people' : `bots:mini:${d.mini ?? ''}`) : `bots:${d.mode ?? ''}`;
};
const rustBotsOnAfter = (def: J, now: boolean) => (isObj(def) && isObj(def.game) ? def.game.bots !== false : now);
const rustBotsNeedBackup = (def: J, botsNow: boolean, c: RustMapConsts = RUST_MAP) => rustPeopleOnlyMap(def, c) && rustBotsOnAfter(def, botsNow);

/* custom.rs custom_pu_kinds: what a custom game with no rules changed gives on a map that isn't a gravity one: the map's
   own pool less gravity kinds, in POWERUPS order; none (or nothing left) the default */
function rustCustomPu(def: J, c: RustMapConsts = RUST_MAP): readonly string[] {
  /* (a gravity map: powerupsFor({}, true, pool), the gravity powerups too) */
  if (rustMapGravity(def) > 0) return rustRulesPu({}, def, c);
  const raw = isObj(def) && Array.isArray(def.powerups) ? def.powerups.filter((x): x is string => typeof x === 'string') : [];
  const pool = c.powerups.filter((k) => raw.includes(k));
  if (pool.length) {
    const out = pool.filter((k) => !c.gravityPu.includes(k));
    if (out.length) return out;
  }
  return c.customPu;
}

/* custom.rs map_problem: why a custom game on this map can't be played on a Rust room (null: it can) */
export function rustCustomMapWhy(def: J, c: RustMapConsts = RUST_MAP): RustMapWhy | null {
  if (!isObj(def)) return 'map missing';
  /* (the other modes it plays, each people only: only when the map's own game turns bots off, peopleonly.rs) */
  /* (and the mini-games it plays, 4797f77c7) */
  const modeOk = (typeof def.mode === 'string' && c.modes.includes(def.mode)) || (def.mode === 'mini' && typeof def.mini === 'string' && c.miniGames.includes(def.mini));
  if (!modeOk || rustBotsNeedBackup(def, true, c)) return 'map mode';
  const g = def.game;
  /* (the map's own rules, MapDef.game.rules: ones it plays on this map, rules.rs rules_problem of the cleaned rules,
     fd7449444; before it, any rule at all: rustMapFeats asks custom-map-rules for them) */
  if (isObj(g) && isObj(g.rules) && rustRulesProblem(cleanRules(g.rules) as Record<string, J>, def, c) !== null) return 'map rules';
  const plain = { ...def };
  delete plain.game;
  if (!rustPlayable(plain, c) && !rustModePlayable(plain, c) && !rustMiniMapOk(plain, c)) return 'map features';
  /* (a gravity map's own abilities: played since f4a2f6501, gravity-abilities: rustMapFeats) */
  /* (over a hard limit, or the portal limits, never; over another soft limit, a map published before the limits, on a
     build that reports custom-soft-limits: rustMapFeats, maplimits.rs, tsoff8c-94) */
  const lim = mapLimitProblem(def as Parameters<typeof mapLimitProblem>[0]);
  if (lim && (lim.hard || portalsOver(def as Parameters<typeof portalsOver>[0]))) return 'map limits';
  const grav = rustMapGravity(def) > 0;
  if (!rustCustomPu(def, c).every((k) => (c.playedPu.includes(k) || (grav && c.gravityPu.includes(k))) && rustLayerPuOk(def, k, c))) return 'map powerups';
  if (rustFloorGap(def)) return 'map engine';
  return null;
}

/* custom.rs floor_gap: a map that needs an engine piece the floor does not have yet (port M4; off until M6): the Builder
   mini-game, and any wall on a moving body. The room decides that one by a dry run of its own world build; this mirror
   names where such walls come from: a piece built as a dynamic body (ctFam hinge, slide, free, drop: cthinge.rs DynBody,
   contraptions.rs crate) whose body draws walls (a gear, or a drawn shape with a node). scripts/floor-gap-test.ts holds
   it to the room's verdicts on every stored map (scripts/fixtures/floor-gap-verdicts.json, written by the room's test). */
const FLOOR_MOVING_FAMS: ReadonlySet<CtFam> = new Set<CtFam>(['hinge', 'slide', 'free', 'drop']);
const drawsWalls = (b: J): boolean => isObj(b) && (b.k === 'gear' || (b.k === 'cad' && isObj(b.node) && Object.keys(b.node).length > 0));
export function rustFloorGap(def: J): 'builder' | 'walled prop' | null {
  if (!isObj(def)) return null;
  if (def.mode === 'mini' && def.mini === 'builder') return 'builder';
  const cts = Array.isArray(def.contraptions) ? def.contraptions : [];
  /* (a piece with no body of its own takes ctread.rs default_body: only the catapult's is a drawn shape, its arm) */
  const bodyOf = (c: J): J => (isObj(c) && c.body !== undefined && c.body !== null ? c.body : isObj(c) && c.kind === 'catapult' ? { k: 'cad', node: { arm: 1 } } : null);
  if (cts.some((c) => isObj(c) && typeof c.kind === 'string' && FLOOR_MOVING_FAMS.has(ctFam(c.kind)) && drawsWalls(bodyOf(c)))) return 'walled prop';
  return null;
}
/* custom.rs FLOOR_GAP_COPY */
export const FLOOR_GAP_COPY = 'This map needs a piece that is not ready on the new engine yet.';

/* ---------- the setup: what the code is and the settings it brings ---------- */

const RUST_CUSTOM_FEAT = 'custom';
const K2 = 'custom-rules', K3L = 'custom-lists', K3G = 'custom-groups';
/* the feats of later widenings (each a /healthz feat the room side added with it) */
const RUST_FEAT_POWERS = 'custom-powers', RUST_FEAT_BALLS = 'custom-balls', RUST_FEAT_HOLDWIN = 'custom-holdwin', RUST_FEAT_TEAMS = 'custom-teams', RUST_FEAT_GRAVITY = 'gravity', RUST_FEAT_RUNS = 'runs';
const RUST_FEAT_KNOCK = 'custom-knock', RUST_FEAT_MINIS = 'custom-minis', RUST_FEAT_OBJECTS = 'custom-objects', RUST_FEAT_TERRAIN = 'custom-terrain', RUST_FEAT_MAPBALLS = 'custom-mapballs', RUST_FEAT_NEUTRALBALLS = 'custom-neutralballs';
const RUST_FEAT_LAYERS = 'custom-layers', RUST_FEAT_BRAIN_LAYERS = 'brain-layers', RUST_FEAT_CRATES = 'custom-crates', RUST_FEAT_LAYER_OBJECTS = 'custom-layer-objects', RUST_FEAT_LAYER_BELTS = 'custom-layer-belts', RUST_FEAT_LAYER_HOLES = 'custom-layer-holes', RUST_FEAT_LAYER_BANDS = 'custom-layer-bands', RUST_FEAT_LAYER_BALLS = 'custom-layer-balls', RUST_FEAT_LAYER_HAZARDS = 'custom-layer-hazards';
const RUST_FEAT_J3AJ = 'j3aj';
const RUST_FEAT_CRATE_MINIS = 'custom-crate-minis', RUST_FEAT_GRAVITY2 = 'gravity-2', RUST_FEAT_GRAVITY_BOX = 'gravity-box', RUST_FEAT_CONVEYORS = 'custom-conveyors', RUST_FEAT_HOLES = 'custom-holes';
/* bea17659c named no feat: custom-layer-balls (0d01f1dac) is the first feat only builds with its code report, so the
   site asks for it until the Rust room names a feat of its own (then only this constant changes) */
const RUST_FEAT_GRAVITY_MODES = 'custom-layer-balls';
/* (volley-sand, volley-water: Sand and Water volleyball, volley.rs: a map of either, or Party mode naming one) */
const RUST_FEAT_VOLLEY_SAND = 'volley-sand', RUST_FEAT_VOLLEY_WATER = 'volley-water';
const RUST_FEAT_DUNGEON = 'custom-dungeon', RUST_FEAT_BOWLING = 'custom-bowling', RUST_FEAT_BOSSFIGHT = 'custom-bossfight', RUST_FEAT_GRAV_PIECES = 'gravity-pieces', RUST_FEAT_CANNONS = 'custom-cannons', RUST_FEAT_GRAV_WATER = 'gravity-water', RUST_FEAT_GRAV_ABILITIES = 'gravity-abilities', RUST_FEAT_GRAV_HAZARDS = 'gravity-hazards', RUST_FEAT_GRAV_OBJECTS = 'gravity-objects', RUST_FEAT_GRAV_FREE_PIECES = 'gravity-free-pieces', RUST_FEAT_GRAV_PROPS = 'gravity-props', RUST_FEAT_HANG = 'custom-hang', RUST_FEAT_GRAV_ONEWAY = 'gravity-oneway', RUST_FEAT_PROPS_PIECES = 'custom-props-pieces', RUST_FEAT_LOOKS = 'custom-looks', RUST_FEAT_TIMERS = 'custom-timers', RUST_FEAT_ONEWAY = 'custom-oneway', RUST_FEAT_GRAVMODES_BOTS = 'custom-gravmodes-bots', RUST_FEAT_PARTY_GRAVBOTS = 'custom-party-gravbots', RUST_FEAT_LAYER_PROPS = 'custom-layer-props', RUST_FEAT_LAYER_PROPS_PIECES = 'custom-layer-props-pieces', RUST_FEAT_LAYER_GRAV_PROPS = 'custom-layer-grav-props', RUST_FEAT_LAYER_CANNONS = 'custom-layer-cannons', RUST_FEAT_PHYSICS = 'custom-physics', RUST_FEAT_DOORS = 'custom-doors', RUST_FEAT_SWAPPADS = 'custom-swappads', RUST_FEAT_EXITS = 'custom-exits', RUST_FEAT_MAGNETS = 'custom-magnets', RUST_FEAT_SHAPES = 'custom-shapes', RUST_FEAT_MODERULES = 'custom-moderules';
const RUST_FEAT_GLASS = 'custom-glass', RUST_FEAT_MOTORS = 'custom-motors', RUST_FEAT_HINGES = 'custom-hinges', RUST_FEAT_PROPS = 'custom-props', RUST_FEAT_LAUNCHERS = 'custom-launchers', RUST_FEAT_MOVABLES = 'custom-movables', RUST_FEAT_MOVABLES_OVER = 'custom-movables-over';
/* (rs-layers4: a see-saw's tilt as a list, a wired act named after an Object.prototype key: rustCtFeats) */
const RUST_FEAT_PROPS_EDGES = 'custom-props-edges';
/* (rs-layer-band: a Race map of layers with free objects on a layer above the ground, rotations.rs fun_map_ok: rustMapFeats) */
const RUST_FEAT_LAYER_RACE_OBJECTS = 'custom-layer-race-objects';
const RUST_FEAT_ABILITIES = 'custom-abilities', RUST_FEAT_HAZARDS = 'custom-hazards', RUST_FEAT_GOAL = 'goal', RUST_FEAT_BOOST = 'custom-boost', RUST_FEAT_ITEMS = 'custom-items';
const RUST_FEAT_LAYER_TILES = 'custom-layer-tiles', RUST_FEAT_LAYER_RAMPS = 'custom-layer-ramps', RUST_FEAT_LAYER_KEYS = 'custom-layer-keys', RUST_FEAT_LAYER_ABILITIES = 'custom-layer-abilities', RUST_FEAT_LAYER_HANG = 'custom-layer-hang', RUST_FEAT_LAYER_GOAL = 'custom-layer-goal', RUST_FEAT_LAYER_KNOCK = 'custom-layer-knock', RUST_FEAT_LAYER_INFECT = 'custom-layer-infect', RUST_FEAT_LAYER_TRAILS = 'custom-layer-trails', RUST_FEAT_SHELL_GRAVITY = 'custom-shell-gravity', RUST_FEAT_RACE_RUNS = 'custom-race-runs', RUST_FEAT_PARTY_MAPS = 'custom-party-maps', RUST_FEAT_BOTS_FLAT_BOSS = 'custom-bots-flat-boss', RUST_FEAT_LAYER_RACE = 'custom-layer-race', RUST_FEAT_LAYER_BALL_MODES = 'custom-layer-balls-modes', RUST_FEAT_LAYER_MINIS = 'custom-layer-minis', RUST_FEAT_LAYER_GRAVITY = 'custom-layer-gravity', RUST_FEAT_LAYER_GRAV_KEYS = 'custom-layer-grav-keys', RUST_FEAT_LAYER_GRAV_PUSHES = 'custom-layer-grav-pushes', RUST_FEAT_LAYER_GRAV_HAZARDS = 'custom-layer-grav-hazards', RUST_FEAT_LAYER_GRAV_PIT = 'custom-layer-grav-pit', RUST_FEAT_LAYER_GRAV_RAMPS = 'custom-layer-grav-ramps', RUST_FEAT_LAYER_GRAV_MODES = 'custom-layer-grav-modes', RUST_FEAT_LAYER_ITEMS = 'custom-layer-items', RUST_FEAT_LAYER_PIECES = 'custom-layer-pieces', RUST_FEAT_USER_MINIS = 'custom-user-minis', RUST_FEAT_TILT_ITEMS = 'custom-tilt-items', RUST_FEAT_KICKERS = 'custom-kickers';
const RUST_FEAT_LAYER_TILT = 'custom-layer-tilt', RUST_FEAT_LAYER_CURLING = 'custom-layer-curling', RUST_FEAT_LAYER_DUNGEON = 'custom-layer-dungeon', RUST_FEAT_LAYER_BOSSFIGHT = 'custom-layer-bossfight', RUST_FEAT_LAYER_GRAV_MINIS = 'custom-layer-grav-minis';
/* (rust-gaps-1 to -9: 5ec2eebc3, 2a34d3011, 1d3fab911, bdbe41992, 0340e189f, 24c0f8645, b2593b990, 0006a15c7, 89d26baf4) */
/* (rust-test-game-clears stopgap: a clear for publishing, mapClears.ts, is reported by a private room on a Node server
   (host.ts ClearTrack); tb-rooms reports none yet. The editor's Test game, a custom game on its map cleaned as
   publishing cleans it (api.ts /api/rooms with a map: id test-...), on a map with a clear (shared/mapPin.ts clearKindOf),
   needs a build reporting custom-clears (the rust-roomkinds worker's ClearTrack port), so until then it plays on Node.
   rustTestGameClears) */
const RUST_FEAT_CLEARS = 'custom-clears';
/* (rs-water: water pools on a multi-layer gravity map, water under a mini-game's ceiling: rustMapFeats) */
const RUST_FEAT_WATER2 = 'custom-water-2';
/* (rs-layers3-4: a map script on a multi-layer map, its things on their own layer: rustLayersPlayable, rustMapFeats) */
const RUST_FEAT_LAYER_SCRIPT = 'custom-layer-script';
/* (rs-layers2: Boost, Boost that never runs out and a player's home on a multi-layer map: rustMapFeats) */
const RUST_FEAT_LAYER_BOOST = 'custom-layer-boost';
/* (rs-layers4: on a multi-layer gravity map free objects past the hazards' and water pools, drawn walls, wall pieces and
   Reach the goal: rustLayersPlayable, rustMapFeats) */
const RUST_FEAT_LAYER_GRAV_OBJECTS = 'custom-layer-grav-objects';
/* (rs-layers5: an arena with a ceiling, Boostball, Skate rink or terrain on a multi-layer map: rustLayersPlayable's mapKeys
   and RUST_LAYER_MINIS, rustMiniUserOk, rustMapFeats) */
const RUST_FEAT_LAYER_SHELL = 'custom-layer-shell';
/* (rs-layers5: Boss fight on its side-view map with layers, its bots from the brain: rustGravBlockMini, rustBrainModeMap,
   rustMapFeats) */
const RUST_FEAT_LAYER_GRAV_BOSS = 'custom-layer-grav-boss';
/* (Rally (small ball): MapDef.rallyBall 'small' on a Rally map, rally.rs small_ball; rustPlayableAs, rustMapFeats) */
const RUST_FEAT_RALLY_SMALL = 'rally-small';
/* (a gravity map's own jump count, MapDef.jumps, gravity.rs; boosts, bombs and orbs back at once, MapDef.padInstant,
   pads.rs: rustPlayableAs opts, rustMapFeats; a build before them refuses such a map) */
const RUST_FEAT_GRAV_JUMPS = 'grav-jumps';
const RUST_FEAT_PAD_INSTANT = 'pad-instant';
/* (portal-route: MapDef.portalRoute, a portal with 2 to 8 exits picking one by team or turn, portalroute.rs;
   rustPlayableAs opts by rustPortalRouteOk, rustMapFeats; a build before it refuses such a map) */
const RUST_FEAT_PORTAL_ROUTE = 'portal-route';
/* (portal-route Player: a portal whose pick is "player", each ball's public slot in its team, portalroute.rs; asked
   only by a map with one, so a server without it never gets such a map) */
const RUST_FEAT_PORTAL_ROUTE_PLAYER = 'portal-route-player';
const ROUTE_MODES: readonly J[] = ['team', 'turn', 'player'];
const ROUTE_MAX = 8;
/* portalroute.rs map_ok: an object of at most 256 entries, each "x,y" (whole numbers 0 to 9999, no leading zeros) to
   team, turn or player, each such portal's distinct oneWay trips (from the ground) at most 8 */
function rustPortalRouteOk(def: J): boolean {
  if (!isObj(def) || !isObj(def.portalRoute)) return false;
  const o = def.portalRoute as Record<string, J>;
  const keys = Object.keys(o);
  if (keys.length > 256) return false;
  const ow = Array.isArray(def.oneWay) ? (def.oneWay as J[]) : [];
  const num = (v: J) => (typeof v === 'number' && Number.isInteger(v) ? v : null);
  return keys.every((k) => {
    const m = /^(0|[1-9][0-9]{0,3}),(0|[1-9][0-9]{0,3})$/.exec(k);
    if (!m || !ROUTE_MODES.includes(o[k])) return false;
    const x = Number(m[1]), y = Number(m[2]);
    const seen = new Set<string>();
    for (const t of ow) {
      if (!Array.isArray(t) || !Array.isArray(t[0])) continue;
      const a = t[0] as J[], b = (Array.isArray(t[1]) ? t[1] : []) as J[];
      if (num(a[0]) !== x || num(a[1]) !== y || (num(a[2]) ?? 0) !== 0) continue;
      /* (an exit's cell: whole numbers within 1e9, the third absent or one; else refused, as portalroute.rs map_ok) */
      const c = (v: J, absent: number | null) => (v === undefined || v === null ? absent : typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 1e9 ? v : null);
      const d = [c(b[0], null), c(b[1], null), c(b[2], 0)];
      if (d.includes(null)) return false;
      seen.add(d.join(','));
    }
    return seen.size <= ROUTE_MAX;
  });
}
/* (Rally's charged kick, Space held: every Rally map, so a build without it never plays Rally; rally.rs, kick.ts CHARGE) */
const RUST_FEAT_RALLY_CHARGE = 'rally-charge';
/* (a map over a soft limit other than the portals', played as the Node room played it: maplimits.rs, tsoff8c-94) */
export const RUST_FEAT_SOFT_LIMITS = 'custom-soft-limits';
/* the raised map limits (server-rs maplimits.rs LIMITS, net.rs FEATS): a map over any of the ones a room held before (V1)
   plays whole only on a build that says this */
export const RUST_FEAT_BIG_MAPS = 'big-maps';
/* (13f: a ranked match's room, server-rs rankedmatch.rs: the scrim seat's `ranked`, fixed rules, idle players to watch
   with a substitute from World's line (ranked-sub), bot seats, the forfeit vote, rankedMatch in the record) */
export const RUST_FEAT_RANKED_MATCH = 'ranked-match';
/* a ranked match's code (rankedLine.ts holds): a process must name ranked-match too */
export const RUST_FEAT_RANKED_MODES = 'ranked-modes';
export const RUST_FEAT_RANKED_OT = 'ranked-ot';
export const RUST_FEAT_RANKED_LEAD = 'ranked-lead';
export const rustRankedNeeds = (n: RustCustomNeeds, game?: string | null): RustCustomNeeds => ('why' in n ? n : { feats: [...new Set([...n.feats, RUST_FEAT_RANKED_MATCH, ...(game && game !== 'capture' ? [RUST_FEAT_RANKED_MODES] : [])])] });
/* (tsoff-7: bots on the layered maps rustLgravBots names) */
const RUST_FEAT_LGRAV_BOTS = 'custom-lgrav-bots';
const RUST_FEAT_MODE_OBJECTS = 'custom-mode-objects', RUST_FEAT_MAP_KEYS = 'custom-map-keys', RUST_FEAT_MODE_BALLS = 'custom-mode-balls', RUST_FEAT_PARTY_ALL = 'custom-party-all', RUST_FEAT_MORE_BOTS = 'custom-more-bots', RUST_FEAT_PLACE_MAPS = 'custom-place-maps', RUST_FEAT_TILT_MAPS = 'custom-tilt-maps', RUST_FEAT_FREE_CANNONS = 'custom-free-cannons', RUST_FEAT_SHELL_MAPS = 'custom-shell-maps';
const RUST_FEAT_MINI_SHELL = 'custom-mini-shell';
/* (tsoff-7: a Skate rink map with the tiles RUST_SKATE_SHELL_TILES names) */
const RUST_FEAT_SKATE_TILES = 'custom-skate-tiles';
const RUST_FEAT_BANDS = 'custom-bands', RUST_FEAT_GRAV_DOORS = 'gravity-doors', RUST_FEAT_HANG_BOTS = 'custom-hang-bots';
const RUST_FEAT_TEAM_RULES = 'custom-team-rules', RUST_FEAT_BOUNCE = 'custom-bounce', RUST_FEAT_ORBS = 'custom-orbs', RUST_FEAT_SLING = 'custom-sling', RUST_FEAT_TETHER = 'custom-tether', RUST_FEAT_MAP_RULES = 'custom-map-rules';
/* (clutch time, shared/clutch.ts: the rule switched off in a custom game; clutch.rs) */
const RUST_FEAT_CLUTCH = 'custom-clutch';
/* (wall jump on gravity maps, shared/wallJump.ts: the host's rule On or Off, and every gravity map it is played on;
   walljump.rs, 17f7f9276; since a wall gives the jumps back, the server's wall-jump-back: one without it plays the
   first rule) */
const RUST_FEAT_WALL_JUMP = 'wall-jump-back';
/* (a map's best view, MapDef.view: a look the room never reads, rotations.rs LOOKS and layers.rs MAP_KEYS since map-view;
   a server without it refuses the field, so a map that has one goes to a server that reports it) */
const RUST_FEAT_MAP_VIEW = 'map-view';
/* (brittle platforms, TrapOpt.brittle on a crumbling tile, on the ground or a layer: net.rs FEATS grav-brittle; a server
   without it plays a full-tile crumbling floor that comes back on top of a ball, so a map with one goes only to a server
   that reports it) */
const RUST_FEAT_GRAV_BRITTLE = 'grav-brittle';
/* (a mode's own collision default, ballrules.rs mode_collide: Lookalikes, Builder run, Infection with hold to turn; a
   server without it plays them with collisions on; the degrade strips nothing, RUST_DEGRADE) */
const RUST_FEAT_MODE_COLLIDE = 'mode-collide';
/* (Infection's hold to turn, the rule infectHold: infect.rs; a server without it refuses the rule, so the degrade takes
   the rule off and the game plays touch to turn, RUST_DEGRADE) */
const RUST_FEAT_INFECT_HOLD = 'infect-hold';
/* (Stomp, the rule and MapDef.stomp: net.rs FEATS stomp. A server without it refuses the map key and drops the rule, so
   a setup with either goes to a server that reports it, or plays without it: RUST_DEGRADE) */
export const RUST_FEAT_STOMP = 'stomp';
/* (mini-builder: Builder run, builder.rs and buildpieces.rs) */
const RUST_FEAT_MINI_BUILDER = 'mini-builder';
const hasBrittle = (def: J) => isObj(def) && [def, ...(Array.isArray(def.layers) ? (def.layers as J[]) : [])].some((v) => isObj(v) && isObj(v.traps) && Object.values(v.traps).some((o) => isObj(o) && o.brittle === true));
/* (a map's world doors, MapDef.doors: a look the room never reads in play, rotations.rs LOOKS and layers.rs MAP_KEYS since
   world-door, which also lands a join with door=<id> beside that door; a server without it refuses the field) */
const RUST_FEAT_WORLD_DOOR = 'world-door';
/* (Party mode's five games that joined the pool, party.rs POOL: a server without them drops them from a host's pick) */
const RUST_PARTY_MORE: readonly string[] = ['koth', 'survival', 'jugg', 'joust', 'gungame'];
const RUST_FEAT_PARTY_MORE = 'custom-party-more';
/* (spikes.rs) yellow spike blocks on a clock or a button; press switches pressed by a hard hit */
const RUST_FEAT_SPIKE_RETRACT = 'spike-retract', RUST_FEAT_SWITCH_HIT = 'switch-hit';
/* which of those a map uses: a £ with mode timed or wired, a ¿ with mode hit (the ground's tiles and settings, and
   each layer's) */
function spikeModes(def: J): { retract: boolean; hit: boolean } {
  const r = { retract: false, hit: false };
  const scan = (tiles: J, traps: J) => {
    if (!Array.isArray(tiles) || !isObj(traps)) return;
    tiles.forEach((row, y) => {
      if (typeof row !== 'string') return;
      chars(row).forEach((ch, x) => {
        if (ch !== '£' && ch !== '¿') return;
        const o = traps[`${x},${y}`], m = isObj(o) ? o.mode : undefined;
        if (ch === '£' && (m === 'timed' || m === 'wired')) r.retract = true;
        if (ch === '¿' && m === 'hit') r.hit = true;
      });
    });
  };
  if (!isObj(def)) return r;
  scan(def.tiles, def.traps);
  if (Array.isArray(def.layers)) for (const L of def.layers) if (isObj(L)) scan(L.tiles, L.traps);
  return r;
}
/* (a gravity race on a course, server-rs goal.rs: the gravRace rule; shared/gravRaceLive.ts) */
const RUST_FEAT_GRAV_RACE = 'grav-race';
/* the hazard tiles (traps.rs, spikes.rs): lasers, spike traps, saws, crumbling floor, the shock floor, spike blocks, switches */
const HAZARD_TILES = '¦¨¤¬÷z£¢¥¡¿©';
/* (Rocket and Spin dash: a process plays each only once it names its feat, spinrocket.rs; a map places them, never a
   rule, so a game gives one only where its map's pool or script does) */
const RUST_FEAT_PU_ROCKET = 'pu-rocket', RUST_FEAT_PU_SPIN = 'pu-spin';
const rustPuFeats = (kinds: readonly string[]): string[] => [...(kinds.includes('rocket') ? [RUST_FEAT_PU_ROCKET] : []), ...(kinds.includes('spin') ? [RUST_FEAT_PU_SPIN] : [])];
const RUST_BASE_PU: readonly string[] = ['grip', 'blast', 'hunter', 'freeze', 'dash', 'oil', 'grapple', 'shock', 'sitter', 'slowmo'];
export const RUST_CUSTOM_PLAYS: Readonly<Record<string, string | null>> = {
  timeLimitMin: RUST_CUSTOM_FEAT, capLimit: RUST_CUSTOM_FEAT, mercy: RUST_CUSTOM_FEAT, teamSize: RUST_CUSTOM_FEAT, bots: RUST_CUSTOM_FEAT,
  botLevel: RUST_CUSTOM_FEAT, botEase: RUST_CUSTOM_FEAT, flagReset: RUST_CUSTOM_FEAT, gravityStyle: RUST_CUSTOM_FEAT, switching: RUST_CUSTOM_FEAT,
  listed: RUST_CUSTOM_FEAT, title: RUST_CUSTOM_FEAT, password: RUST_CUSTOM_FEAT, mapId: RUST_CUSTOM_FEAT,
  specFull: RUST_CUSTOM_FEAT,
  rules: null,
  'rule:accel': K2, 'rule:topSpeed': K2, 'rule:boostPower': K2, 'rule:superBoost': K2, 'rule:boostRespawn': K2, 'rule:bombRespawn': K2,
  'rule:puLength': K2, 'rule:puRespawn': K2, 'rule:puFirst': K2, 'rule:respawn': K2, 'rule:otRespawn': K2, 'rule:overtime': K2,
  'rule:otJuke': K2, 'rule:kiss': K2, 'rule:puPreview': K2, 'rule:extraPu': K2,
  /* (layers P0, ballrules.rs: ball collisions and tagging; under custom-rules, no feat of their own) */
  'rule:collide': RUST_FEAT_BALLS, 'rule:tagging': RUST_FEAT_BALLS,
  /* (the powerup switches: custom-rules, and custom-powers too when the game then gives a kind past RUST_BASE_PU) */
  'rule:pu': K2,
  /* (3b1416ec9: win by hold time; 0d23fb9ad: 3 and 4 teams) */
  'rule:holdWin': RUST_FEAT_HOLDWIN, 'rule:teams': RUST_FEAT_TEAMS, 'rule:miniTeams': RUST_FEAT_TEAMS,
  list: K3L, pool: K3L, group: K3G, queue: null,
  /* (custom-3, cups.rs: cup matches and scrims, each also its own kind in RUST_ROOMS) */
  cup: 'custom-matches', scrim: 'custom-matches',
  /* (9485b4d86: Lives, Pop yourself, Choose your spawn, behind their own feat) */
  'rule:lives': 'custom-lives', 'rule:selfPop': 'custom-lives', 'rule:spawnPick': 'custom-lives',
  /* (a12ef9613: spare balls, spares.rs) */
  'rule:spares': 'custom-spares',
  /* (8671d1fa5: Eggball, Frisbee and Rally on the ground without props, through the brain) */
  'bots:egg': 'custom-egg-bots', 'bots:disc': 'custom-egg-bots', 'bots:rally': 'custom-egg-bots',
  /* (b2b9b00dc: the gravity mini-games, from the brain with the gravity block) */
  'bots:mini:hoops': 'custom-gravminis-bots', 'bots:mini:volley': 'custom-gravminis-bots', 'bots:mini:heavyweights': 'custom-gravminis-bots', 'bots:mini:ledgearrows': 'custom-gravminis-bots',
  /* (volley-sand, volley-water: Sand and Water volleyball, volley.rs; their bots the brain's Volleyball) */
  'bots:mini:sandvolley': RUST_FEAT_VOLLEY_SAND, 'bots:mini:watervolley': RUST_FEAT_VOLLEY_WATER,
  /* (mini-builder: Builder run's bots in the room) */
  'bots:mini:builder': RUST_FEAT_MINI_BUILDER,
  /* (500dc1857: multi-layer maps, a map holding layers needs custom-layers: rustMapFeats; 966b68e1e: their bots through
     the brain, brain-layers) */
  layers: RUST_FEAT_LAYERS,
  'bots:layers': RUST_FEAT_BRAIN_LAYERS,
  /* (8ea7ea35c: free objects, item pads and water on a multi-layer map: rustMapFeats) */
  'layer-objects': RUST_FEAT_LAYER_OBJECTS,
  /* (7d96cc8e0: conveyors, sand and conveyor strips on a multi-layer map: rustMapFeats) */
  'layer-belts': RUST_FEAT_LAYER_BELTS,
  /* (66cc2b892: black and white holes on a multi-layer map, tiles, objects or a holes setting: rustMapFeats) */
  'layer-holes': RUST_FEAT_LAYER_HOLES,
  /* (9bec4767a: elastic bands on a multi-layer map: rustMapFeats) */
  'layer-bands': RUST_FEAT_LAYER_BANDS,
  /* (0d01f1dac: map balls on a multi-layer map: rustMapFeats) */
  'layer-balls': RUST_FEAT_LAYER_BALLS,
  /* (7d47b26be: every hazard on every layer of a multi-layer map: rustMapFeats) */
  'layer-hazards': RUST_FEAT_LAYER_HAZARDS,
  /* (e799d6e54: crates and movable blocks, people only for now: the brain's copy has no live props; a map holding one
     needs custom-crates: rustMapFeats) */
  crates: RUST_FEAT_CRATES,
  /* (40fb51805: past the crates, each on top of custom-crates: glass panes; motors (spinners, pendulums); hinges, slides,
     rope bridges and anvil droppers; crates of any body, sticky and slick props, anvils: rustCtFeats) */
  glass: RUST_FEAT_GLASS, motors: RUST_FEAT_MOTORS, hinges: RUST_FEAT_HINGES, props: RUST_FEAT_PROPS,
  /* (7a4ae0760: cannonball launchers; movable drawn shapes, each a crate with its shape, custom-props too) */
  launchers: RUST_FEAT_LAUNCHERS, movables: RUST_FEAT_MOVABLES,
  /* (rs-egg: movables past MOVABLE_MAX, which stay walls) */
  'movables-over': RUST_FEAT_MOVABLES_OVER,
  /* (8671d1fa5: bots on a top-down capture the flag or neutral flag map with crates, through the brain; on another
     mode's map with crates people only) */
  'bots:crates': 'custom-crates-bots', 'bots:crates-mode': null,
  /* (ada13717b: bots on Eggball, Frisbee, Rally, Infection, Light trails, Knockout and Race maps with crates) */
  'bots:eggcrates': 'custom-eggcrates-bots',
  /* (a mini-game people only: a gravity mini-game's map with its gravity taken off) */
  'bots:mini-people': null,
  /* (f7cfb6911: Knockout, its rules and its bots through the brain) */
  'rule:knockWins': 'custom-knock', 'rule:knockTeams': 'custom-knock', 'bots:knock': 'custom-knock', 'bots:mini:knockout': 'custom-knock',
  /* (3779fd3ae: the brain plays bots on gravity maps of capture the flag and neutral flag, gravbrain.rs) */
  'bots:gravity': 'brain-gravity',
  /* (another mode's gravity map, a mini-game's the brain doesn't play there too: people only) */
  'bots:gravity-mode': null,
  /* (f668c4803: Infection, Light trails, Knockout, races, Eggball, Frisbee and Rally on a gravity map, bots through the
     brain with the gravity block) */
  'bots:gravmode': RUST_FEAT_GRAVMODES_BOTS,
  /* (bea17659c, no feat of its own: gravity maps of Infection, Light trails, Eggball, Frisbee, Rally, races and
     Knockout, and cannons and ball pits on a top-down map, on the first feat only builds with it report,
     RUST_FEAT_GRAVITY_MODES) */
  'gravity-modes': RUST_FEAT_GRAVITY_MODES,
  /* (6038efde2: bots on a gravity Reach the goal map, from the brain with the gravity block, playing badly) */
  'bots:gravgoal': RUST_FEAT_GRAVITY2,
  /* (6038efde2: Jump, Jump height and Air tags let through on a gravity map, where they do nothing; played on a top-down
     map since 5935f1173, which needs custom-moderules too: rustCustomSettingsNeeds) */
  /* (4f931c157: Box movement, the rule and a map's gravityStyle box: rustMapFeats) */
  'rule:boxy': RUST_FEAT_GRAVITY_BOX,
  'rule:jump': RUST_FEAT_GRAVITY2, 'rule:jumpHeight': RUST_FEAT_GRAVITY2, 'rule:airTags': RUST_FEAT_GRAVITY2,
  'rule:doubleJump': RUST_FEAT_J3AJ, 'rule:classicWalls': RUST_FEAT_J3AJ,
  'rule:jump3d': RUST_FEAT_J3AJ,
  /* (f73aeab92: Herding and Curling on their own maps, the map's crates, their bots through the brain) */
  'bots:mini:herd': RUST_FEAT_CRATE_MINIS, 'bots:mini:curling': RUST_FEAT_CRATE_MINIS,
  /* (883f274dd: Dungeon on its own map: a map of it needs custom-dungeon, rustMapFeats) */
  /* (60513f274: its bots through the brain) */
  dungeon: RUST_FEAT_DUNGEON, 'bots:mini:dungeon': 'custom-dungeon-bots',
  /* (00ec3c32b: Bowling on its own map, its bots through the brain; a map of it, or Party mode picking it, needs
     custom-bowling: rustMapFeats, rustCustomSettingsNeeds) */
  'bots:mini:bowling': RUST_FEAT_BOWLING,
  /* (54088b9fe: Boss fight on its own map, people only: a map of it needs custom-bossfight, rustMapFeats) */
  /* (d8dbaf10c: its bots through the brain with its mode block and the gravity block) */
  bossfight: RUST_FEAT_BOSSFIGHT, 'bots:mini:bossfight': 'custom-bossfight-bots',
  /* (6cd0d0cd0: grind rails, kickers, bumper posts, magnet walls and loops on a gravity map: rustMapFeats) */
  'gravity-pieces': RUST_FEAT_GRAV_PIECES,
  /* (fcc10602a: water, sand, cannons and the ball pit on a gravity map: rustMapFeats) */
  'gravity-water': RUST_FEAT_GRAV_WATER,
  /* (f4a2f6501: abilities on a gravity map, the rule or the map's own set: rustMapFeats, rustCustomSettingsNeeds) */
  'gravity-abilities': RUST_FEAT_GRAV_ABILITIES,
  /* (5f1b2e8a4: portals, conveyors, holes, ramps and the hazards on a gravity map, their tiles and the hazards' objects;
     18a2ee333: the free objects, item pads and map balls on one; e58383ff7: its springs, fans, kickers, zones and rails
     as objects: rustMapFeats) */
  /* (30c4035e2: the physics set, Classic or TagBalls, physset.rs; with extraPu at its default it also turns the extra
     powerups on, rustRulesPu as rules.rs powerups_for) */
  'rule:physics': RUST_FEAT_PHYSICS,
  /* (10d4bc053: timed doors, swap pads, portal exits and the other new floor tiles, magnet walls on a top-down map:
     rustMapFeats) */
  doors: RUST_FEAT_DOORS, swappads: RUST_FEAT_SWAPPADS, exits: RUST_FEAT_EXITS, magnets: RUST_FEAT_MAGNETS,
  /* (c2a008d01: the ball shape; let through on every map, the room keeping the ball on a mini-game's map or an arena
     with a ceiling and the box winning on a Box movement map, shapes.rs) */
  'rule:shape': RUST_FEAT_SHAPES,
  /* (5935f1173 with a14146bb8's feat: the modes' own rules read live; a map's bumpers' kicks and weighted spawns:
     rustMapFeats; Jump, Jump height and Air tags on a top-down map: rustCustomSettingsNeeds) */
  'rule:raceLaps': RUST_FEAT_MODERULES, 'rule:raceStyle': RUST_FEAT_MODERULES, 'rule:raceTeams': RUST_FEAT_MODERULES, 'rule:infectSlow': RUST_FEAT_MODERULES,
  'rule:trailSecs': RUST_FEAT_MODERULES, 'rule:trailWins': RUST_FEAT_MODERULES, 'rule:discStall': RUST_FEAT_MODERULES, 'rule:bbDemo': RUST_FEAT_MODERULES,
  moderules: RUST_FEAT_MODERULES,
  /* (a15b1b37a: the looks rules, nothing in play) */
  'rule:minimap': RUST_FEAT_LOOKS, 'rule:chatBubbles': RUST_FEAT_LOOKS, 'rule:flagMarks': RUST_FEAT_LOOKS, 'rule:eventMsgs': RUST_FEAT_LOOKS,
  /* (timers-01: the host's Respawn timers switch, nothing in play; a server without it plays the game with them allowed, RUST_DEGRADE) */
  'rule:respawnTimers': RUST_FEAT_TIMERS,
  /* (8efd5561d: one-way walls on a top-down map: rustMapFeats) */
  oneway: RUST_FEAT_ONEWAY,
  /* (f991a32ac: Party mode with bots and a gravity mini-game: rustCustomSettingsNeeds) */
  'party-gravbots': RUST_FEAT_PARTY_GRAVBOTS,
  /* (ffba98d16: crates, movable blocks and every contraption on a multi-layer map's floors: rustMapFeats) */
  'layer-props': RUST_FEAT_LAYER_PROPS,
  /* (rs-lprops: props beside any tile or free object on a multi-layer map, and props on a gravity map with layers: rustMapFeats) */
  'layer-props-pieces': RUST_FEAT_LAYER_PROPS_PIECES, 'layer-grav-props': RUST_FEAT_LAYER_GRAV_PROPS,
  /* (377bcb8c6: cannons on any layer and the ball pit on the ground of a multi-layer map: rustMapFeats) */
  'layer-cannons': RUST_FEAT_LAYER_CANNONS,
  /* (97811f95d: props on a gravity map, bands on a gravity flag map, a gravity race's free objects, the freeobjs kinds
     on gravity Infection, Light trails, Eggball, Frisbee and Race maps; f9675e736: Hangout people only, the freeobjs
     kinds on gravity Rally and Knockout maps; d90254ee3: one-way walls on a gravity map; f9deff976: any tile or free
     object on a props map of one floor: rustMapFeats) */
  'gravity-props': RUST_FEAT_GRAV_PROPS, hang: RUST_FEAT_HANG, 'gravity-oneway': RUST_FEAT_GRAV_ONEWAY, 'props-pieces': RUST_FEAT_PROPS_PIECES,
  'gravity-hazards': RUST_FEAT_GRAV_HAZARDS, 'gravity-objects': RUST_FEAT_GRAV_OBJECTS, 'gravity-free-pieces': RUST_FEAT_GRAV_FREE_PIECES,
  /* (72c4f9fc3: Cannon wars on Siege, its bots through the brain; a map of it needs custom-cannons, rustMapFeats) */
  'bots:mini:cannons': RUST_FEAT_CANNONS,
  /* (412bb56ed: Reach the goal on a flat map, and six more mini-games, through the brain) */
  'bots:goal': 'brain-modes',
  'bots:mini:koth': 'brain-modes', 'bots:mini:survival': 'brain-modes', 'bots:mini:jugg': 'brain-modes', 'bots:mini:joust': 'brain-modes', 'bots:mini:gungame': 'brain-modes', 'bots:mini:tilt': 'brain-modes',
  /* (b1b80d892: Arrows and Death arrows) */
  'bots:mini:arrows': 'brain-modes', 'bots:mini:deatharrows': 'brain-modes',
  /* (6906ee878: Boostball) */
  'bots:mini:boostball': 'brain-modes',
  /* (9f41371e0: Skate rink) */
  'bots:mini:skate': 'brain-modes',
  /* (458601cf3: Simon says) */
  'bots:mini:simon': 'brain-modes',
  /* (ce9d2a8cc: free objects on a top-down capture the flag or neutral flag map; a map holding one needs it: rustMapFeats) */
  objects: RUST_FEAT_OBJECTS,
  /* (9f41371e0: smooth terrain, a map's own: rustMapFeats) */
  terrain: RUST_FEAT_TERRAIN,
  /* (3ae268177: red and blue map balls on a top-down capture the flag or neutral flag map, bots too; a map holding one
     needs it: rustMapFeats) */
  mapballs: RUST_FEAT_MAPBALLS,
  /* (6242ab4cc: neutral map balls; a map holding one needs it too: rustMapFeats) */
  neutralballs: RUST_FEAT_NEUTRALBALLS,
  /* (7d23cd4e1: conveyor strips; 84176455c: black and white holes, tiles G w, objects and the holes setting; a map holding
     one needs it: rustMapFeats) */
  conveyors: RUST_FEAT_CONVEYORS, holes: RUST_FEAT_HOLES,
  /* (4797f77c7: custom mini-games, their rules) */
  'rule:spleefRegrow': 'custom-minis', 'rule:hwWins': 'custom-minis', 'rule:hwTeams': 'custom-minis',
  /* (9d20f3682: the brain plays Light trails and races, and these mini-games, brainx.rs) */
  'bots:trails': 'brain-modes', 'bots:race': 'brain-modes',
  'bots:mini:gold': 'brain-modes', 'bots:mini:chairs': 'brain-modes', 'bots:mini:paint': 'brain-modes', 'bots:mini:memory': 'brain-modes', 'bots:mini:redlight': 'brain-modes',
  'bots:mini:spleef': 'brain-modes', 'bots:mini:hockey': 'brain-modes', 'bots:mini:dodge': 'brain-modes', 'bots:mini:wisp': 'brain-modes',
  /* (4a333d866: abilities play; their bots think in the brain since 325a3775a, custom-abilities-bots since 8cb65577d) */
  'bots:abilities': 'custom-abilities-bots',
  /* (8cb65577d: Boost and item pads; a bot doesn't fetch or use items on a Rust room, so item pads and bots stay on Node) */
  'rule:boost': 'custom-boost', 'rule:items': 'custom-items',
  /* (3b2a93bb5: bots on item pads through the brain) */
  'bots:items': 'custom-items-bots',
  'rule:abilities': 'custom-abilities', 'rule:abRope': 'custom-abilities', 'rule:abReel': 'custom-abilities', 'rule:abFuel': 'custom-abilities',
  'rule:abDeadly': 'custom-abilities', 'rule:abArrowFx': 'custom-abilities', 'rule:abHp': 'custom-abilities',
  /* (050b23dc5: the bot brain plays these on a plain map, modebrain.rs; peopleonly.rs then counts the map as not people only) */
  'bots:infect': 'brain-modes', 'bots:mini:keepaway': 'brain-modes', 'bots:mini:freeze': 'brain-modes', 'bots:mini:potato': 'brain-modes',
  /* (efd620f25: minimum ping, minping.rs) */
  minPing: 'custom-minping',
  /* (1427f0b65: Party mode, party.rs: only when it plays 2 or more games, all ones mini.rs plays and, with bots on, ones
     the brain plays: rustPartyWhy) */
  party: 'custom-party',
  /* (custom-sandbox: a group's custom game with Sandbox on, sandbox.rs; checked as the room keeps it, rustSandboxNeeds) */
  sandbox: 'custom-sandbox',
  /* (8c997902f: Free for all, Bodyguards and Shuffle storm, teammech.rs; Bounciness, bounce.rs; Powerup pickup and Mystery
     powerups changed in play, purules.rs; Team sling, teammech.rs; Tethers, tether.rs. A map's rotating or unclaimed
     orbs, sling or tethers ask the same feats: rustMapFeats) */
  'rule:ffa': RUST_FEAT_TEAM_RULES, 'rule:guard': RUST_FEAT_TEAM_RULES, 'rule:shuffle': RUST_FEAT_TEAM_RULES, 'rule:bounce': RUST_FEAT_BOUNCE,
  'rule:puPickup': RUST_FEAT_ORBS, 'rule:puMystery': RUST_FEAT_ORBS, 'rule:sling': RUST_FEAT_SLING, 'rule:tether': RUST_FEAT_TETHER,
  orbs: RUST_FEAT_ORBS, sling: RUST_FEAT_SLING, tether: RUST_FEAT_TETHER,
  /* (clutch time off, clutch.rs) */
  'rule:clutch': RUST_FEAT_CLUTCH,
  /* (Eggball overtime's answer switched off, eggot.rs: a room without the feat egg-answer plays it off already) */
  'rule:eggAnswer': RUST_FEAT_MODERULES,
  /* (the Wall jump rule, On or Off: 17f7f9276; a gravity map past mini-games' and arenas with a ceiling: rustMapFeats) */
  'rule:wallJump': RUST_FEAT_WALL_JUMP, 'rule:gravRace': RUST_FEAT_GRAV_RACE, 'wall-jump': RUST_FEAT_WALL_JUMP,
  /* (Infection's hold to turn: infect-hold) */
  'rule:infectHold': RUST_FEAT_INFECT_HOLD,
  /* (Stomp, stomp.rs; MapDef.stomp: rustMapFeats) */
  'rule:stomp': RUST_FEAT_STOMP,
  /* (fd7449444: a map with its own rules, each rule by its own row too; Jump, course timed runs, extra life pieces and the
     mini-games' pieces on a capture the flag or neutral flag map: rustMapFeats) */
  'map-rules': RUST_FEAT_MAP_RULES,
  /* (8dee0fb1b: elastic bands on a top-down capture map of one floor, a top-down Hangout map's free objects, map balls and
     bands; timed doors, swap pads and portal exits on a gravity map: rustMapFeats) */
  bands: RUST_FEAT_BANDS, 'gravity-doors': RUST_FEAT_GRAV_DOORS,
  'bots:hang': RUST_FEAT_HANG_BOTS, 'bots:hang-people': null,
  /* (e3557bdce: one-way walls, doors, swap pads, exits, the floor-only tiles, low walls, springs, fans and magnet walls on
     a multi-layer map, its ground or any layer: rustMapFeats) */
  'layer-tiles': RUST_FEAT_LAYER_TILES,
  /* (0e4d86d1d: ramps on a multi-layer map, its ground or any layer; 0b79be127: the map keys and layer keys above, and the
     Jump rule there (older builds took it and played no hops): rustMapFeats, rustCustomSettingsNeeds) */
  'layer-ramps': RUST_FEAT_LAYER_RAMPS, 'layer-keys': RUST_FEAT_LAYER_KEYS,
  /* (4de408c4d: abilities on a multi-layer map, the map's own set or the rule (older builds refused the rule there and
     kept the map out of a list): rustMapFeats, rustCustomSettingsNeeds) */
  'layer-abilities': RUST_FEAT_LAYER_ABILITIES,
  /* (d1acdf7a4: Hangout on a multi-layer map, its bots from the brain as on one floor: rustMapFeats) */
  'layer-hang': RUST_FEAT_LAYER_HANG,
  /* (923cb248e: Reach the goal on a multi-layer map, its bots from the goal's brain, floor-blind: rustMapFeats) */
  'layer-goal': RUST_FEAT_LAYER_GOAL,
  /* (ba09fbf59: Knockout on a multi-layer map, a ball on any floor dropping over the ground's void: rustMapFeats) */
  'layer-knock': RUST_FEAT_LAYER_KNOCK,
  /* (b3797c94a, b34827f66: Infection and Light trails on a multi-layer map, their bots from the mode's brain: rustMapFeats) */
  'layer-infect': RUST_FEAT_LAYER_INFECT, 'layer-trails': RUST_FEAT_LAYER_TRAILS,
  /* (420b4e0da: races on a multi-layer map; e21e92bc2: Eggball, Frisbee and Rally there: rustMapFeats) */
  'layer-race': RUST_FEAT_LAYER_RACE, 'layer-balls-modes': RUST_FEAT_LAYER_BALL_MODES,
  /* (rs-layer-band: free objects on a Race map's layers above the ground: rustMapFeats) */
  'layer-race-objects': RUST_FEAT_LAYER_RACE_OBJECTS,
  /* (5cb63643a: 24 mini-games on a multi-layer map, a user's map of one: rustMapFeats) */
  'layer-minis': RUST_FEAT_LAYER_MINIS,
  /* (815f006ec .. 74ae5e009: a gravity map with layers, and on it the map keys, holes and belts, hazards, the ball pit,
     ramps and the other modes: rustMapFeats) */
  'layer-gravity': RUST_FEAT_LAYER_GRAVITY, 'layer-grav-keys': RUST_FEAT_LAYER_GRAV_KEYS, 'layer-grav-pushes': RUST_FEAT_LAYER_GRAV_PUSHES, 'layer-grav-hazards': RUST_FEAT_LAYER_GRAV_HAZARDS, 'layer-grav-pit': RUST_FEAT_LAYER_GRAV_PIT, 'layer-grav-ramps': RUST_FEAT_LAYER_GRAV_RAMPS, 'layer-grav-modes': RUST_FEAT_LAYER_GRAV_MODES,
  /* (0d8495e0d: Hover and Tilt pads, tilt switches and kickers on a multi-layer map: rustMapFeats) */
  'layer-items': RUST_FEAT_LAYER_ITEMS,
  /* (13efb26e0: free springs, fans, low gravity and flip zones, rails and cannons on a multi-layer map: rustMapFeats) */
  'layer-pieces': RUST_FEAT_LAYER_PIECES,
  /* (rust-layer-kinds: Tilt maze and the floor's tilt, Curling, Dungeon, Boss fight with its gravity off and the gravity games
     on a multi-layer map: rustMapFeats) */
  'layer-tilt': RUST_FEAT_LAYER_TILT, 'layer-curling': RUST_FEAT_LAYER_CURLING, 'layer-dungeon': RUST_FEAT_LAYER_DUNGEON, 'layer-bossfight': RUST_FEAT_LAYER_BOSSFIGHT, 'layer-grav-minis': RUST_FEAT_LAYER_GRAV_MINIS,
  /* (rust-gaps-10 2a2fdb5e6: a ceiling on a gravity map, a Race map's own race timed runs; rust-gaps-11 ba93c7900: Party
     mode's community maps and its lobby's move, any Party setting; rust-gaps-12 54c5c4cf0: bots in Boss fight off its
     gravity map: rustMapFeats, rustCustomSettingsNeeds, botsRow) */
  'shell-gravity': RUST_FEAT_SHELL_GRAVITY, 'race-runs': RUST_FEAT_RACE_RUNS, 'party-maps': RUST_FEAT_PARTY_MAPS, 'bots:mini-flatboss': RUST_FEAT_BOTS_FLAT_BOSS,
  /* (e31063b63: a user's map of a mini-game, any id; bots on a gravity mini-game's map with props, its gravity on: rustMapFeats, botsRow) */
  'user-minis': RUST_FEAT_USER_MINIS, 'bots:gravmini-props': RUST_FEAT_USER_MINIS,
  /* (16e483767: Hover and Tilt item pads and tilt switches on a map of one floor; b8bb67747: free kickers top-down:
     rustMapFeats) */
  'tilt-items': RUST_FEAT_TILT_ITEMS, kickers: RUST_FEAT_KICKERS,
  /* (rust-gaps-1 to -9: free objects and map balls on every mode's map, the map keys, marks, tiles and objects it now
     reads, a party of every game, more bots, a player's home, the floor's tilt, free cannons, a ceiling on any map:
     rustMapFeats, rustCustomSettingsNeeds) */
  'mode-objects': RUST_FEAT_MODE_OBJECTS, 'map-keys': RUST_FEAT_MAP_KEYS, 'mode-balls': RUST_FEAT_MODE_BALLS, 'party-all': RUST_FEAT_PARTY_ALL,
  'bots:gravcrates': RUST_FEAT_MORE_BOTS, 'bots:mini-flatgrav': RUST_FEAT_MORE_BOTS,
  /* (tsoff-7) */
  'bots:lgrav': RUST_FEAT_LGRAV_BOTS,
  place: RUST_FEAT_PLACE_MAPS, tilt: RUST_FEAT_TILT_MAPS, 'free-cannons': RUST_FEAT_FREE_CANNONS, shell: RUST_FEAT_SHELL_MAPS,
  /* (the editor's Test game on a map with a clear: its clear counts toward publishing only where the room reports it) */
  clear: RUST_FEAT_CLEARS,
};
/* the editor's Test game (api.ts /api/rooms with a map: its id test-...) on a map whose clear counts toward publishing
   (shared/mapPin.ts clearKindOf: captures on capture the flag, neutral flag, Eggball and Rally maps, finishes on races
   and Reach the goal maps) */
const rustTestGameClears = (def: J) => isObj(def) && typeof def.id === 'string' && def.id.startsWith('test-') && typeof def.mode === 'string' && clearKindOf(def as { mode: never; goal?: unknown }) !== null;
/* what each row is called in a note */
const ASK_WORDS: Record<string, string> = {
  clear: 'an editor test game’s clear for publishing', rules: 'custom rules', list: 'a saved map list', pool: 'ticked maps', queue: 'a group’s map queue', group: 'a group’s custom game', 'rule:spares': 'spare balls', 'rule:lives': 'lives',
  'rule:selfPop': 'Pop yourself', 'rule:spawnPick': 'Choose your spawn', 'rule:pu': 'powerup switches', 'rule:holdWin': 'hold to win', 'rule:teams': '3 or 4 teams', 'rule:miniTeams': 'mini-game teams', minPing: 'minimum ping', party: 'Party mode', sandbox: 'a sandbox',
  'bots:lgrav': 'bots on this multi-layer map', 'bots:hang': 'bots in Hangout', 'bots:hang-people': 'bots in Hangout on a gravity map of two layers', 'bots:gravcrates': 'bots on a side-view gravity map with crates or movable blocks', 'bots:mini-flatgrav': 'bots in this mini-game off its gravity map', 'bots:gravmini-props': 'bots in this mini-game on a map with crates or movable blocks', 'bots:mini-flatboss': 'bots in Boss fight off its gravity map', 'bots:egg': 'bots in Eggball', 'bots:disc': 'bots in Frisbee', 'bots:rally': 'bots in Rally', 'bots:infect': 'bots in Infection', 'bots:trails': 'bots in Light trails', 'bots:race': 'bots in a race', 'bots:gravity': 'bots on a side-view gravity map', 'bots:gravity-mode': 'bots in this mode on a side-view gravity map', 'bots:gravmode': 'bots in this mode on a side-view gravity map', 'bots:gravgoal': 'bots in Reach the goal on a side-view gravity map', 'bots:mini:herd': 'bots in Herding', 'bots:mini:curling': 'bots in Curling', 'bots:mini:dungeon': 'bots in Dungeon', 'bots:mini:bowling': 'bots in Bowling', 'bots:mini:bossfight': 'bots in Boss fight', 'bots:mini:cannons': 'bots in Cannon wars', 'bots:layers': 'bots on a multi-layer map', 'bots:crates': 'bots on a map with crates or movable blocks', 'bots:crates-mode': 'bots on a map with crates or movable blocks in this mode', 'bots:eggcrates': 'bots on a map with crates or movable blocks in this mode', 'bots:mini-people': 'bots in this mini-game off its gravity map', 'bots:mini:hoops': 'bots in Basketball', 'bots:mini:volley': 'bots in Volleyball', 'bots:mini:heavyweights': 'bots in Heavyweights', 'bots:mini:ledgearrows': 'bots in Ledge arrows', 'bots:goal': 'bots in Reach the goal', 'bots:abilities': 'bots with abilities', 'bots:items': 'bots with item pads', 'bots:mini:keepaway': 'bots in Keep-away', 'bots:mini:freeze': 'bots in Freeze tag', 'bots:mini:potato': 'bots in Hot potato', 'bots:mini:arrows': 'bots in Arrows', 'bots:mini:boostball': 'bots in Boostball', 'bots:mini:skate': 'bots in Skate rink', 'bots:mini:simon': 'bots in Simon says', 'bots:knock': 'bots in Knockout', 'bots:mini:knockout': 'bots in Knockout', 'bots:mini:deatharrows': 'bots in Death arrows',
};
/* a setting left at what a new custom game has asks for nothing (rules {}, minimum ping off, no list, ...) */
const unset = (k: string, v: J) => {
  if (v === undefined || v === null || v === false) return true;
  if (k === 'rules') return isObj(v) && !Object.keys(v).length;
  /* (Party mode: null is off; anything but an object is ignored, party.rs) */
  if (k === 'party') return !isObj(v);
  if (k === 'queue' || k === 'list' || k === 'pool') return (Array.isArray(v) && !v.length) || (isObj(v) && Array.isArray(v.maps) && !v.maps.length);
  if (k === 'minPing') return typeof v === 'number' && Math.round(v / 10) * 10 < 10;
  return false;
};

/* ---------- the rules (rules.rs) ---------- */

/* rules.rs's own constants: the rule keys it plays (PLAYED) and its copies of constants.ts CLASSIC_POWERUPS,
   OPT_IN_POWERUPS, GRAVITY_POWERUPS (the test compares each with the Rust source) */
interface RustRulesConsts {
  played: readonly string[];
  classicPu: readonly string[];
  optInPu: readonly string[];
  gravityPu: readonly string[];
}
const RUST_RULES: RustRulesConsts = {
  played: ['physics', 'shape', 'boxy', 'knockWins', 'knockTeams', 'miniTeams', 'teams', 'holdWin', 'accel', 'topSpeed', 'boostPower', 'superBoost', 'boostRespawn', 'bombRespawn', 'puLength', 'puRespawn', 'puFirst', 'respawn', 'otRespawn', 'overtime', 'otJuke', 'kiss', 'puPreview', 'extraPu', 'collide', 'tagging', 'selfPop', 'spawnPick', 'lives', 'abilities', 'abRope', 'abReel', 'abFuel', 'abDeadly', 'abArrowFx', 'abHp', 'boost', 'items', 'spares', 'spleefRegrow', 'hwWins', 'hwTeams', 'minimap', 'chatBubbles', 'flagMarks', 'eventMsgs', 'respawnTimers', /* (5935f1173: the modes' own rules, read live; Jump, Jump height and Air tags on a top-down map) */ 'raceLaps', 'raceStyle', 'raceTeams', /* (a gravity race, goal.rs) */ 'gravRace', 'infectSlow', 'infectHold', 'trailSecs', 'trailWins', 'discStall', 'bbDemo', /* (Eggball overtime's answer, eggot.rs) */ 'eggAnswer', 'jump', 'jumpHeight', 'airTags', /* (the Jump 3D rule's air jump and the Rapier 3D room's classic walls, rules.rs; kept in a room only where expgate.rs allows) */ 'doubleJump', 'classicWalls', /* (8c997902f: Free for all, Bodyguards, Shuffle storm, Bounciness, Mystery powerups, Powerup pickup, Team sling, Tethers) */ 'ffa', 'guard', 'shuffle', 'bounce', 'puMystery', 'puPickup', 'sling', 'tether', /* (clutch time, clutch.rs) */ 'clutch', /* (17f7f9276: wall jump, walljump.rs) */ 'wallJump', /* (Stomp, stomp.rs) */ 'stomp'],
  classicPu: ['grip', 'blast', 'hunter'],
  optInPu: ['swap', 'blink'],
  gravityPu: ['triple', 'walljump', 'glide', 'pound', 'jet'],
};
/* rules.rs value and on: a rule's value, or its default (cleanRules keeps only values that differ from it) */
const ruleVal = (r: Record<string, J>, k: string) => (typeof r[k] === 'number' ? (r[k] as number) : (RULE_DEFS.find((d) => d.key === k)?.def ?? 0));
const ruleOn = (r: Record<string, J>, k: string) => ruleVal(r, k) !== 0;
/* rules.rs powerups_for: the kinds a custom game with these (cleaned) rules gives on this map (rules.ts powerupsFor(rules,
   gravity, def.powerups): a gravity map keeps the gravity kinds) */
function rustRulesPu(r: Record<string, J>, def: J, c: RustMapConsts = RUST_MAP, rc: RustRulesConsts = RUST_RULES): string[] {
  const grav = rustMapGravity(def) > 0;
  const ev = Math.trunc(ruleVal(r, 'extraPu'));
  const extras = ev === 1 ? true : ev === 0 ? ruleOn(r, 'physics') : false;
  const extra = (k: string) => !rc.classicPu.includes(k) && !rc.optInPu.includes(k);
  const raw = isObj(def) && Array.isArray(def.powerups) ? def.powerups.filter((x): x is string => typeof x === 'string') : [];
  const pool = c.powerups.filter((k) => raw.includes(k));
  if (pool.length) {
    const set = (k: string) => (typeof r[`pu_${k}`] === 'number' ? (r[`pu_${k}`] as number) : undefined);
    const fits = (k: string) => grav || !rc.gravityPu.includes(k);
    const xtra = (k: string) => extra(k) && !rc.gravityPu.includes(k);
    const list = c.powerups.filter((k) => (pool.includes(k) && fits(k) && set(k) !== 0 && (extras || !xtra(k))) || (set(k) === 1 && fits(k) && (extras || !xtra(k))));
    if (list.length) return list;
    return rustRulesPu(r, { gravity: (def as Record<string, J>).gravity }, c, rc);
  }
  const opt = rc.optInPu.filter((k) => ruleOn(r, `pu_${k}`));
  const out = [...rc.classicPu];
  if (extras) out.push(...c.powerups.filter((k) => extra(k) && ruleOn(r, `pu_${k}`) && (grav || !rc.gravityPu.includes(k))));
  else if (grav) out.push(...rc.gravityPu.filter((k) => ruleOn(r, `pu_${k}`)));
  out.push(...opt);
  return out;
}
/* rules.rs rules_problem: the first rule key it doesn't play, or "pu_<kind>" for a kind the game would then give that it
   doesn't; null: it plays them on this map */
function rustRulesProblem(r: Record<string, J>, def: J, c: RustMapConsts = RUST_MAP, rc: RustRulesConsts = RUST_RULES): string | null {
  const grav = rustMapGravity(def) > 0;
  /* (Jump, Jump height and Air tags do nothing on a gravity map: air.ts hopOn and airTagsOn never on one; 6038efde2) */
  const gravNoop = (x: string) => grav && ['jump', 'jumpHeight', 'airTags', 'doubleJump'].includes(x);
  const k = Object.keys(r).find((x) => !rc.played.includes(x) && !x.startsWith('pu_') && !gravNoop(x));
  if (k) return k;
  /* (abilities on a gravity map: gravity's own sums, played since f4a2f6501, gravity-abilities: rustCustomSettingsNeeds) */
  /* (and on a multi-layer map since 4de408c4d: each cast on its ball's floor, custom-layer-abilities:
     rustCustomSettingsNeeds) */
  const pu = rustRulesPu(r, def, c, rc).find((x) => (!c.playedPu.includes(x) && !(grav && rc.gravityPu.includes(x))) || !rustLayerPuOk(def, x, c));
  return pu ? `pu_${pu}` : null;
}

/* what a code is: a custom game (Play with friends, a map's page), a group's custom game, a cup match, a scrim */
export type CustomCodeKind = 'custom' | 'group' | 'cup' | 'scrim';
interface CustomSetup {
  kind: CustomCodeKind;
  /* config/<code>'s map (room_configs.def) */
  map: J;
  /* the settings the room will be given beyond its map's own (a group's: groups.ts GroupPrivate) */
  settings?: Record<string, J> | null;
  /* a map by id, as the room would load it from World (a list's or ticked maps' maps: each must be one it plays) */
  resolve?: (id: string) => J;
}
type Plays = Readonly<Record<string, string | null>>;
export type RustCustomNeeds = { why: string } | { feats: string[] };
const noRow = (k: string) => ({ why: `it asks for ${ASK_WORDS[k] ?? (k.startsWith('rule:') ? `the rule ${k.slice(5, 25)}` : `the setting ${k.slice(0, 20)}`)}, which the Rust room does not play yet` });

/* party.rs party_settings and party_game_ok: why a Party mode setting can't play on a Rust room, or null: its games
   (those in its pool, once each) are 2 or more, every one a mini-game mini.rs plays and, with bots on, one whose bots the
   brain plays */
function rustPartyWhy(party: J, botsOn: boolean, c: RustMapConsts = RUST_MAP): string | null {
  if (!isObj(party)) return null;
  const games: string[] = [];
  for (const g of Array.isArray(party.games) ? party.games : []) if (typeof g === 'string' && c.partyPool.includes(g) && !games.includes(g)) games.push(g);
  /* (fewer than two: a party of every game of the pool, rust-gaps-4 bdbe41992, custom-party-all: rustCustomSettingsNeeds) */
  const pick = games.length >= 2 ? games : [...c.partyPool];
  /* (with bots on, the gravity mini-games too: f991a32ac, party.rs party_game_ok) */
  const bad = pick.find((g) => !c.miniGames.includes(g) || (botsOn && !c.brainModes.includes(g) && !c.gravMinis.includes(g)));
  return bad ? `its Party mode plays ${bad.slice(0, 20)}${botsOn && c.miniGames.includes(bad) ? ' with bots' : ''}, which the Rust room does not play yet` : null;
}

/* the Jump rules: no-ops on a gravity map (6038efde2), played on a top-down one (5935f1173) */
const JUMP_RULES = ['jump', 'jumpHeight', 'airTags'];
/* the feats a process must name to host these settings on this map, or why no build can */
function rustCustomSettingsNeeds(settings: Record<string, J> | null | undefined, plays: Plays = RUST_CUSTOM_PLAYS, map: J = {}, resolve?: (id: string) => J, c: RustMapConsts = RUST_MAP): RustCustomNeeds {
  const feats = new Set<string>();
  const need = (row: string) => {
    const f = plays[row];
    if (!f) return noRow(row);
    feats.add(f);
    return null;
  };
  for (const [k, v] of Object.entries(settings ?? {})) {
    if (unset(k, v)) continue;
    if (k === 'rules') {
      /* (as the room takes them: cleaned, rules.rs clean_rules = rules.ts cleanRules; each key by its own row, the
         powerup switches by what the game then gives) */
      const r = cleanRules(v) as Record<string, J>;
      for (const key of Object.keys(r)) {
        const no = need(key.startsWith('pu_') ? 'rule:pu' : `rule:${key}`);
        if (no) return no;
      }
      const bad = rustRulesProblem(r, map, c);
      if (bad) return bad.startsWith('pu_') ? { why: `its rules give a powerup the Rust room does not play (${bad.slice(3)})` } : noRow(`rule:${bad}`);
      if (rustRulesPu(r, map, c).some((x) => !RUST_BASE_PU.includes(x) && !c.gravityPu.includes(x))) feats.add(RUST_FEAT_POWERS);
      for (const f of rustPuFeats(rustRulesPu(r, map, c))) feats.add(f);
      /* (the abilities rule on a gravity map: f4a2f6501) */
      if (rustMapGravity(map) > 0 && ruleVal(r, 'abilities') !== 0) feats.add(RUST_FEAT_GRAV_ABILITIES);
      /* (Jump, Jump height and Air tags on a map that isn't a gravity one: 5935f1173) */
      if (rustMapGravity(map) <= 0 && JUMP_RULES.some((x) => x in r)) feats.add(RUST_FEAT_MODERULES);
      /* (Jump on a multi-layer map: older builds took it and played no hops, 0b79be127) */
      if (rustLayered(map) && ruleVal(r, 'jump') !== 0) feats.add(RUST_FEAT_LAYER_KEYS);
      /* (abilities on a multi-layer map: 4de408c4d) */
      if (rustLayered(map) && ruleVal(r, 'abilities') !== 0) feats.add(RUST_FEAT_LAYER_ABILITIES);
      continue;
    }
    if (k === 'party') {
      const why = rustPartyWhy(v, settings?.bots !== false, c);
      if (why) return { why };
      /* (fewer than two of the pool's games named: a party of every game, bdbe41992) */
      const named = new Set(isObj(v) && Array.isArray(v.games) ? v.games.filter((g) => typeof g === 'string' && c.partyPool.includes(g)) : []);
      if (named.size < 2) feats.add(RUST_FEAT_PARTY_ALL);
      /* (one of the five that joined the pool among the host's pick: custom-party-more) */
      if ([...named].some((g) => RUST_PARTY_MORE.includes(g as string))) feats.add(RUST_FEAT_PARTY_MORE);
      /* (any Party setting: its community maps and the lobby's move, ba93c7900) */
      feats.add(RUST_FEAT_PARTY_MAPS);
      /* (Bowling among its games: mini8.rs, 00ec3c32b) */
      if (isObj(v) && Array.isArray(v.games) && v.games.includes('bowling')) feats.add(RUST_FEAT_BOWLING);
      /* (Sand or Water volleyball among its games: volley.rs) */
      if (isObj(v) && Array.isArray(v.games) && v.games.includes('sandvolley')) feats.add(RUST_FEAT_VOLLEY_SAND);
      if (isObj(v) && Array.isArray(v.games) && v.games.includes('watervolley')) feats.add(RUST_FEAT_VOLLEY_WATER);
      /* (a gravity mini-game among its games with bots on: f991a32ac) */
      if (settings?.bots !== false && isObj(v) && Array.isArray(v.games) && v.games.some((g) => typeof g === 'string' && c.partyPool.includes(g) && c.gravMinis.includes(g))) feats.add(RUST_FEAT_PARTY_GRAVBOTS);
    }
    const no = need(k);
    if (no) return no;
    /* (a list's or ticked maps' maps: each one the room plays, lists.rs; with the rules too) */
    const ids = k === 'pool' && Array.isArray(v) ? v : k === 'list' && isObj(v) && Array.isArray(v.maps) ? v.maps : [];
    if (ids.length && !resolve) return { why: `the maps of ${ASK_WORDS[k]} could not be checked` };
    /* (a map's own abilities rule stays on as the game moves to a map without settings of its own: with a multi-layer map
       in the same list, custom-layer-abilities; older builds dropped that map from the list) */
    let ownAbilities = false, anyLayered = false;
    for (const id of ids) {
      const def = typeof id === 'string' ? resolve!(id) : null;
      const why = rustCustomMapWhy(def, c);
      const its = k === 'pool' ? 'its ticked maps have' : 'its saved map list has';
      if (why) return { why: `${its} a map the Rust room can't play (${typeof id === 'string' ? id.slice(0, 40) : '?'}: ${why})` };
      const r = isObj(settings?.rules) ? (cleanRules(settings!.rules) as Record<string, J>) : {};
      const bad = Object.keys(r).length ? rustRulesProblem(r, def, c) : null;
      if (bad) return { why: `${its} a map on which its rules give a powerup the Rust room does not play (${typeof id === 'string' ? id.slice(0, 40) : '?'})` };
      for (const f of rustMapFeats(def, c)) feats.add(f);
      /* (the map's own rules, taken when the game moves to it: nextgame.rs take_map_game, fd7449444; each by its row) */
      if (isObj(def) && isObj(def.game) && isObj(def.game.rules)) {
        const own = rustCustomSettingsNeeds({ rules: def.game.rules }, plays, def, undefined, c);
        if ('why' in own) return { why: `${its} a map whose own rules the Rust room does not play yet (${typeof id === 'string' ? id.slice(0, 40) : '?'})` };
        for (const f of own.feats) feats.add(f);
      }
      if (Object.keys(r).length && rustRulesPu(r, def, c).some((x) => !RUST_BASE_PU.includes(x) && !c.gravityPu.includes(x))) feats.add(RUST_FEAT_POWERS);
      for (const f of rustPuFeats(rustRulesPu(r, def, c))) feats.add(f);
      if (rustMapGravity(def) > 0 && Object.keys(r).length && ruleVal(r, 'abilities') !== 0) feats.add(RUST_FEAT_GRAV_ABILITIES);
      if (rustMapGravity(def) <= 0 && JUMP_RULES.some((x) => x in r)) feats.add(RUST_FEAT_MODERULES);
      if (rustLayered(def) && ruleVal(r, 'jump') !== 0) feats.add(RUST_FEAT_LAYER_KEYS);
      if (rustLayered(def) && ruleVal(r, 'abilities') !== 0) feats.add(RUST_FEAT_LAYER_ABILITIES);
      if (isObj(def) && isObj(def.game) && isObj(def.game.rules) && ruleVal(cleanRules(def.game.rules) as Record<string, J>, 'abilities') !== 0) ownAbilities = true;
      if (rustLayered(def)) anyLayered = true;
    }
    if (ownAbilities && anyLayered) feats.add(RUST_FEAT_LAYER_ABILITIES);
  }
  return { feats: [...feats] };
}
/* a custom game's setup: the feats a process must name to host it (always RUST_CUSTOM_FEAT), or why it stays off Rust */
export function rustCustomNeeds(s: CustomSetup, plays: Plays = RUST_CUSTOM_PLAYS, c: RustMapConsts = RUST_MAP): RustCustomNeeds {
  const feats = new Set<string>([RUST_CUSTOM_FEAT]);
  if (s.kind === 'cup' || s.kind === 'scrim') {
    const f = plays[s.kind];
    if (!f) return { why: `it is a ${s.kind === 'cup' ? 'cup match' : 'scrim'}, a kind Rust does not take yet` };
    feats.add(f);
  }
  if (s.kind === 'group') {
    if (!plays.group) return { why: `it is ${ASK_WORDS.group}, which the Rust room does not play yet` };
    feats.add(plays.group);
  }
  const map = rustCustomMapWhy(s.map, c);
  /* (named for its bots only when bots off would play: a mode it never plays is its mode) */
  const botsWhy = map === 'map mode' && rustBotsNeedBackup(s.map, true, c) && rustCustomMapWhy({ ...(s.map as Record<string, J>), game: { ...(isObj((s.map as Record<string, J>).game) ? ((s.map as Record<string, J>).game as Record<string, J>) : {}), bots: false } }, c) !== 'map mode';
  if (map === 'map engine') return { why: FLOOR_GAP_COPY };
  if (map) return { why: botsWhy ? noRow(botsRow(s.map)).why : `its map is one the Rust room can't play (${map})` };
  /* (a group's settings with bots on, on a map of a mode it plays people only: custom.rs refuses bots there) */
  if (rustPeopleOnlyMap(s.map, c) && isObj(s.settings) && s.settings.bots !== undefined && s.settings.bots !== false) {
    const f = plays[botsRow(s.map)];
    if (!f) return noRow(botsRow(s.map));
    feats.add(f);
  }
  /* (a mode the bot brain plays, with bots on (its map's own game, else a new game's, or a group's settings): a build
     whose brain plays it, brain-modes; a gravity map's capture the flag or neutral flag, brain-gravity) */
  /* (and Eggball, Frisbee and Rally on the ground, a top-down flag map's crates, the gravity mini-games: 8671d1fa5,
     b2b9b00dc) */
  if (rustBrainModeMap(s.map, c) || rustGravBrainMap(s.map) || rustGravGoalBots(s.map) || rustEggBots(s.map) || (rustHasProps(s.map) && rustPropsBots(s.map)) || rustGravMiniBots(s.map, c) || rustGravModeBots(s.map, c) || rustHangBots(s.map, c) || rustFlatGravMini(s.map, c)) {
    const botsOn = isObj(s.settings) && s.settings.bots !== undefined ? s.settings.bots !== false : rustBotsOnAfter(s.map, true);
    if (botsOn) {
      const f = plays[botsRow(s.map)];
      if (!f) return noRow(botsRow(s.map));
      feats.add(f);
    }
  }
  /* (abilities with bots on: a bot holds no ability key on a Rust room, abilities.rs) */
  {
    const rules = [isObj(s.map) && isObj(s.map.game) ? s.map.game.rules : null, s.settings?.rules].find((r) => isObj(r));
    const ab = abilityCfg(isObj(rules) ? (cleanRules(rules) as never) : undefined, s.map as Parameters<typeof abilityCfg>[1], true) !== null;
    const botsOn = isObj(s.settings) && s.settings.bots !== undefined ? s.settings.bots !== false : rustBotsOnAfter(s.map, true);
    if (ab && botsOn) {
      const f = plays['bots:abilities'];
      if (!f) return noRow('bots:abilities');
      feats.add(f);
    }
    /* (a multi-layer map with bots on: each ball's floor on the brain's state, brain.rs) */
    if (rustLayered(s.map) && botsOn) {
      const f = plays['bots:layers'];
      if (!f) return noRow('bots:layers');
      feats.add(f);
    }
    /* (item pads with bots on: the Node room's bots fetch and use items, not ported) */
    if (hasItemPads(s.map) && botsOn) {
      const f = plays['bots:items'];
      if (!f) return noRow('bots:items');
      feats.add(f);
    }
  }
  /* (the editor's Test game on a map with a clear: a build reporting clears, custom-clears) */
  if (rustTestGameClears(s.map)) {
    const f = plays.clear;
    if (!f) return noRow('clear');
    feats.add(f);
  }
  /* (what the map itself asks of a build: hold to win, collisions, extra powerups) */
  for (const f of rustMapFeats(s.map, c)) feats.add(f);
  /* (the map's own settings, MapDef.game, as the room takes them: takeMapGame; then the group's) */
  for (const set of [isObj(s.map) && isObj(s.map.game) ? s.map.game : null, s.settings]) {
    const n = rustCustomSettingsNeeds(set, plays, s.map, s.resolve, c);
    if ('why' in n) return n;
    for (const f of n.feats) feats.add(f);
  }
  return { feats: [...feats] };
}

const RUST_FEAT_HANG_ROOMS = 'hang-rooms';
/* a shared room's map vote: not in a place, nor on a world map (one with doors: server-rs door.rs has_doors) */
const rustHangVotes = (map: J, place: boolean) => !place && !(isObj(map) && Array.isArray(map.doors) && map.doors.length > 0);
const rustHangPicks = (home: string) => (HANG_PICKS.includes(home) ? [...HANG_PICKS] : [home, ...HANG_PICKS]);
export function rustHangNeeds(o: { map: J; place: boolean; resolve: (id: string) => J }, plays: Plays = RUST_CUSTOM_PLAYS, c: RustMapConsts = RUST_MAP): RustCustomNeeds {
  if (!isObj(o.map)) return { why: 'its map is missing' };
  const feats = new Set<string>([RUST_FEAT_HANG_ROOMS]);
  const home = { ...o.map };
  if (o.place) delete home.place;
  const maps: [string, J][] = [['its map', home]];
  /* (a world map, one with doors: no map vote, as in a place: server-rs hangrooms.rs make_hangout) */
  if (rustHangVotes(home, o.place)) for (const id of rustHangPicks(String(home.id ?? ''))) if (id !== home.id) maps.push([`its vote's map ${id.slice(0, 40)}`, o.resolve(id)]);
  for (const [what, m] of maps) {
    if (!isObj(m)) return { why: `${what} could not be checked` };
    /* (bots off: map_problem_with(def, false); the setting the room never changes) */
    const off = { ...m, game: { ...(isObj(m.game) ? m.game : {}), bots: false } };
    const n = rustCustomNeeds({ kind: 'custom', map: off, settings: null }, plays, c);
    if ('why' in n) return { why: `${what}: ${n.why}` };
    for (const f of n.feats) feats.add(f);
  }
  return { feats: [...feats] };
}

export const rustSandboxOn = (settings: J) => isObj(settings) && settings.sandbox === true;
export function rustSandboxNeeds(s: CustomSetup, plays: Plays = RUST_CUSTOM_PLAYS, c: RustMapConsts = RUST_MAP): RustCustomNeeds {
  const feats = new Set<string>();
  for (const physics of [0, 1]) {
    const n = rustCustomNeeds({ ...s, settings: { ...(s.settings ?? {}), sandbox: true, bots: true, rules: sandboxRules(physics) as Record<string, J> } }, plays, c);
    if ('why' in n) return n;
    for (const f of n.feats) feats.add(f);
  }
  return { feats: [...feats] };
}

/* runs.rs course_sizes: a map whose timed runs are a course (its timedRuns, a Reach the goal map, a built-in or generated
   gravity map you capture on) */
function rustCourse(def: J): boolean {
  if (!isObj(def)) return false;
  if (isObj(def.timedRuns)) return def.timedRuns.kind === 'course';
  if (rustGoalOn(def)) return true;
  if (typeof def.id === 'string' && def.id.startsWith('u-')) return false;
  if (def.mode === 'race') return false;
  return rustMapGravity(def) > 0 && (def.mode === 'ctf' || def.mode === 'nf');
}

/* what a map the Rust room plays asks of a process's build beyond custom: its hold to win (custom-holdwin), its own
   collisions or tagging (custom-balls), mystery orbs, or a powerup past RUST_BASE_PU from its pool or its script
   (custom-powers) */
export function rustMapFeats(def: J, c: RustMapConsts = RUST_MAP): string[] {
  if (!isObj(def)) return [];
  const out: string[] = [];
  if (!empty(def.holdWin)) out.push(RUST_FEAT_HOLDWIN);
  const v1 = mapLimitProblem(def as Parameters<typeof mapLimitProblem>[0], V1);
  if (v1) out.push(RUST_FEAT_SOFT_LIMITS, RUST_FEAT_BIG_MAPS);
  /* (a side-view gravity map: gravity.rs; a course with timed runs: runs.rs course_sizes; Reach the goal: goal.rs) */
  if (rustMapGravity(def) > 0) out.push(RUST_FEAT_GRAVITY);
  if (rustCourse(def)) out.push(RUST_FEAT_RUNS);
  if (rustGoalOn(def)) out.push(RUST_FEAT_GOAL);
  /* (a map's own abilities set: abilities.rs; on a multi-layer map 4de408c4d) */
  if (truthy(def.abilities)) out.push(RUST_FEAT_ABILITIES);
  if (truthy(def.abilities) && rustLayered(def)) out.push(RUST_FEAT_LAYER_ABILITIES);
  /* (Knockout: knock.rs; a mini-game: mini.rs) */
  if (def.mode === 'knock') out.push(RUST_FEAT_KNOCK);
  if (def.mode === 'mini') out.push(RUST_FEAT_MINIS);
  /* (smooth terrain: terrain.rs) */
  if (!empty(def.terrain)) out.push(RUST_FEAT_TERRAIN);
  /* (free objects, signs included: freeobjs.rs; a movable block is a prop, contraptions.rs) */
  if (Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && freeObjOk(o, c))) out.push(RUST_FEAT_OBJECTS);
  /* (map balls: spares.rs) */
  if (Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && o.kind === 'ball')) out.push(RUST_FEAT_MAPBALLS);
  if (Array.isArray(def.objects) && def.objects.some(neutralBall)) out.push(RUST_FEAT_NEUTRALBALLS);
  /* (layers: layers.rs; crates and movable blocks: contraptions.rs) */
  if (rustLayered(def)) out.push(RUST_FEAT_LAYERS);
  /* (objects or water on one: layers.rs obj_ok, water.rs, 8ea7ea35c) */
  const water = (rows: J) => Array.isArray(rows) && rows.some((r) => typeof r === 'string' && r.includes('?'));
  if (rustLayered(def) && ((Array.isArray(def.objects) && def.objects.length > 0) || water(def.tiles) || (def.layers as J[]).some((L) => isObj(L) && water(L.tiles)))) out.push(RUST_FEAT_LAYER_OBJECTS);
  /* (rs-water: a water pool on one with gravity: layers.rs; water under a mini-game's ceiling, Boostball's and Skate rink's:
     rotations.rs MINI_SHELL_TILES) */
  const pool = Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && o.kind === 'water');
  const shellMini = def.mode === 'mini' && typeof def.mini === 'string' && Object.prototype.hasOwnProperty.call(c.miniMaps, def.mini) && c.miniMaps[def.mini].extra.includes('shell');
  if ((rustLayered(def) && rustMapGravity(def) > 0 && pool) || (shellMini && water(def.tiles))) out.push(RUST_FEAT_WATER2);
  /* (rs-layers2: Boost or a player's home on one: layers.rs MAP_KEYS) */
  if (rustLayered(def) && (!empty(def.boost) || !empty(def.boostInf) || !empty(def.place))) out.push(RUST_FEAT_LAYER_BOOST);
  /* (rs-layers5) */
  if (rustLayered(def) && (!empty(def.shell) || !empty(def.terrain) || (def.mode === 'mini' && (def.mini === 'boostball' || def.mini === 'skate')))) out.push(RUST_FEAT_LAYER_SHELL);
  /* (conveyors, sand, their speeds or conveyor strips on one: belts.rs, 7d96cc8e0) */
  const belt = (rows: J) => Array.isArray(rows) && rows.some((r) => typeof r === 'string' && chars(r).some((ch) => '6482fyla§'.includes(ch)));
  if (rustLayered(def) && (belt(def.tiles) || !empty(def.conveyorSpeed) || (def.layers as J[]).some((L) => isObj(L) && (belt(L.tiles) || !empty(L.conveyorSpeed))) || (Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && o.kind === 'conveyor')))) out.push(RUST_FEAT_LAYER_BELTS);
  /* (black and white holes on one, any layer: holes.rs, 66cc2b892) */
  const hole = (rows: J) => Array.isArray(rows) && rows.some((r) => typeof r === 'string' && (r.includes('G') || r.includes('w')));
  if (rustLayered(def) && (hole(def.tiles) || !empty(def.holes) || (def.layers as J[]).some((L) => isObj(L) && (hole(L.tiles) || !empty(L.holes))) || (Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && (o.kind === 'blackhole' || o.kind === 'whitehole'))))) out.push(RUST_FEAT_LAYER_HOLES);
  /* (elastic bands on one: belts.rs, 9bec4767a) */
  if (rustLayered(def) && Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && o.kind === 'band')) out.push(RUST_FEAT_LAYER_BANDS);
  /* (map balls on one: spares.rs, 0d01f1dac) */
  if (rustLayered(def) && Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && o.kind === 'ball')) out.push(RUST_FEAT_LAYER_BALLS);
  /* (the hazards on one: their tiles on any layer, traps on the map or a layer, tracks, their objects: trapslayers.rs, 7d47b26be) */
  const haz = (rows: J) => Array.isArray(rows) && rows.some((r) => typeof r === 'string' && chars(r).some((ch) => HAZARD_TILES.includes(ch)));
  if (rustLayered(def) && (haz(def.tiles) || !empty(def.traps) || !empty(def.tracks) || (def.layers as J[]).some((L) => isObj(L) && (haz(L.tiles) || !empty(L.traps))) || (Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && typeof o.kind === 'string' && c.playedObj.includes(o.kind))))) out.push(RUST_FEAT_LAYER_HAZARDS);
  if (rustHasProps(def)) out.push(RUST_FEAT_CRATES, ...rustCtFeats(def, c));
  /* (conveyor strips: strips.rs; black and white holes: holes.rs) */
  if (Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && o.kind === 'conveyor')) out.push(RUST_FEAT_CONVEYORS);
  if (!empty(def.holes) || (Array.isArray(def.tiles) && def.tiles.some((r) => typeof r === 'string' && (r.includes('G') || r.includes('w')))) || (Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && (o.kind === 'blackhole' || o.kind === 'whitehole')))) out.push(RUST_FEAT_HOLES);
  /* (Herding and Curling: mini7.rs, f73aeab92) */
  if (def.mode === 'mini' && (def.mini === 'herd' || def.mini === 'curling')) out.push(RUST_FEAT_CRATE_MINIS);
  /* (Dungeon: dungeon.rs, 883f274dd) */
  if (def.mode === 'mini' && def.mini === 'dungeon') out.push(RUST_FEAT_DUNGEON);
  /* (Bowling: mini8.rs, 00ec3c32b) */
  if (def.mode === 'mini' && def.mini === 'bowling') out.push(RUST_FEAT_BOWLING);
  /* (Sand and Water volleyball: volley.rs) */
  if (def.mode === 'mini' && def.mini === 'sandvolley') out.push(RUST_FEAT_VOLLEY_SAND);
  if (def.mode === 'mini' && def.mini === 'watervolley') out.push(RUST_FEAT_VOLLEY_WATER);
  /* (Builder run: builder.rs) */
  if (def.mode === 'mini' && def.mini === 'builder') out.push(RUST_FEAT_MINI_BUILDER);
  /* (Boss fight: dungeon.rs, 54088b9fe) */
  if (def.mode === 'mini' && def.mini === 'bossfight') out.push(RUST_FEAT_BOSSFIGHT);
  /* (a gravity map of a mode past the flag modes, a top-down map's cannons or ball pits: bea17659c) */
  if (rustMapGravity(def) > 0 && typeof def.mode === 'string' && def.mode !== 'ctf' && def.mode !== 'nf' && def.mode !== 'mini') out.push(RUST_FEAT_GRAVITY_MODES);
  if (rustMapGravity(def) <= 0 && def.mode !== 'mini' && Array.isArray(def.tiles) && def.tiles.some((r) => typeof r === 'string' && (r.includes('V') || r.includes('°')))) out.push(RUST_FEAT_GRAVITY_MODES);
  /* (props on a multi-layer map: ctlayers.rs, ffba98d16) */
  if (rustLayered(def) && rustHasProps(def)) out.push(RUST_FEAT_LAYER_PROPS);
  /* (cannons on any layer, the ball pit on the ground, of a multi-layer map: cannon.rs, pit.rs, 377bcb8c6) */
  const has = (rows: J, ch: string) => Array.isArray(rows) && rows.some((r) => typeof r === 'string' && r.includes(ch));
  /* (the second group of LAYER_TILES on the ground or any layer of one: e3557bdce) */
  const tiles2 = (rows: J) => Array.isArray(rows) && rows.some((r) => typeof r === 'string' && chars(r).some((ch) => RUST_LAYER_TILES2.includes(ch)));
  if (rustLayered(def) && (tiles2(def.tiles) || (def.layers as J[]).some((L) => isObj(L) && tiles2(L.tiles)))) out.push(RUST_FEAT_LAYER_TILES);
  /* (its third, the ramps: 0e4d86d1d) */
  const tiles3 = (rows: J) => Array.isArray(rows) && rows.some((r) => typeof r === 'string' && chars(r).some((ch) => RUST_LAYER_TILES3.includes(ch)));
  if (rustLayered(def) && (tiles3(def.tiles) || (def.layers as J[]).some((L) => isObj(L) && tiles3(L.tiles)))) out.push(RUST_FEAT_LAYER_RAMPS);
  /* (the map keys and layer keys it reads there since 0b79be127) */
  if (rustLayered(def) && (RUST_LAYER_MAP_KEYS2.some((k) => !empty(def[k])) || (def.layers as J[]).some((L) => isObj(L) && RUST_LAYER_KEYS2.some((k) => !empty(L[k]))))) out.push(RUST_FEAT_LAYER_KEYS);
  if (rustLayered(def) && (has(def.tiles, 'V') || has(def.tiles, '°') || (def.layers as J[]).some((L) => isObj(L) && has(L.tiles, 'V')))) out.push(RUST_FEAT_LAYER_CANNONS);
  /* (timed doors, swap pads, portal exits and floor tiles, magnet walls on a top-down map that isn't a mini-game's:
     10d4bc053. The egg's tile e is Eggball's and Frisbee's own, played before: not counted there) */
  if (rustMapGravity(def) <= 0 && def.mode !== 'mini' && Array.isArray(def.tiles)) {
    const rows = def.tiles.filter((r): r is string => typeof r === 'string');
    const any = (set: string, skip = '') => rows.some((r) => chars(r).some((ch) => set.includes(ch) && !skip.includes(ch)));
    const egg = def.mode === 'egg' || def.mode === 'disc' ? 'e' : '';
    if (any(RUST_TILES2.doors)) out.push(RUST_FEAT_DOORS);
    if (any(RUST_TILES2.swappads)) out.push(RUST_FEAT_SWAPPADS);
    if (any(RUST_TILES2.exits + RUST_TILES2.pieces, egg)) out.push(RUST_FEAT_EXITS);
    if (any(RUST_TILES2.magnets)) out.push(RUST_FEAT_MAGNETS);
  }
  /* (bumpers' own kicks, spawns' radii and weights: bumpers.rs, room.rs spawn_w, 5935f1173; a race's spawnAll of radius
     only played before) */
  if (!empty(def.bumperKick) || !empty(def.spawnOpts) || (!empty(def.spawnAll) && def.mode !== 'race')) out.push(RUST_FEAT_MODERULES);
  /* (one-way walls: oneway.rs, 8efd5561d) */
  if (rustMapGravity(def) <= 0 && Array.isArray(def.tiles) && def.tiles.some((r) => typeof r === 'string' && chars(r).some((ch) => RUST_ONEWAY_TILES.includes(ch)))) out.push(RUST_FEAT_ONEWAY);
  /* (gravity parts 11 to 14: 97811f95d, f9675e736, d90254ee3, f9deff976) */
  /* (a map's best view: map-view) */
  if (!empty(def.view)) out.push(RUST_FEAT_MAP_VIEW);
  /* (brittle platforms: grav-brittle) */
  if (hasBrittle(def)) out.push(RUST_FEAT_GRAV_BRITTLE);
  /* (a mode's own collision default, from the map and its own rules: mode-collide) */
  if (modeCollide(isObj(def.game) && isObj(def.game.rules) ? (cleanRules(def.game.rules) as never) : undefined, def as never)) out.push(RUST_FEAT_MODE_COLLIDE);
  /* (Stomp's default, on the map or a gravity layer: stomp) */
  if (def.stomp !== undefined || (Array.isArray(def.layers) && (def.layers as J[]).some((l) => isObj(l) && l.stomp !== undefined))) out.push(RUST_FEAT_STOMP);
  /* (world doors: world-door) */
  if (!empty(def.doors)) out.push(RUST_FEAT_WORLD_DOOR);
  if (def.mode === 'hang') out.push(RUST_FEAT_HANG);
  /* (Hangout on a multi-layer map: d1acdf7a4) */
  if (def.mode === 'hang' && rustLayered(def)) out.push(RUST_FEAT_LAYER_HANG);
  /* (Reach the goal on a multi-layer map: 923cb248e) */
  if (rustGoalOn(def) && rustLayered(def)) out.push(RUST_FEAT_LAYER_GOAL);
  /* (Knockout on a multi-layer map: ba09fbf59) */
  if (def.mode === 'knock' && rustLayered(def)) out.push(RUST_FEAT_LAYER_KNOCK);
  /* (Infection and Light trails on a multi-layer map: b3797c94a, b34827f66) */
  if (def.mode === 'infect' && rustLayered(def)) out.push(RUST_FEAT_LAYER_INFECT);
  if (def.mode === 'trails' && rustLayered(def)) out.push(RUST_FEAT_LAYER_TRAILS);
  /* (a race, Eggball, Frisbee or Rally on a multi-layer map: 420b4e0da, e21e92bc2) */
  if (def.mode === 'race' && rustLayered(def)) out.push(RUST_FEAT_LAYER_RACE);
  /* (and a free object on a layer above its ground, not one dropped: rs-layer-band) */
  if (def.mode === 'race' && rustLayered(def) && Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && !onGround(o) && !droppedObj(o, nLayers(def), c))) out.push(RUST_FEAT_LAYER_RACE_OBJECTS);
  if (RUST_LAYER_BALL_MODES.includes(def.mode as string) && rustLayered(def)) out.push(RUST_FEAT_LAYER_BALL_MODES);
  /* (a mini-game on a multi-layer map: 5cb63643a) */
  if (def.mode === 'mini' && rustLayered(def)) out.push(RUST_FEAT_LAYER_MINIS);
  /* (rust-layer-kinds: the floor's tilt or Tilt maze, Curling, Dungeon, Boss fight and the gravity games on a multi-layer map,
     each on its own feat) */
  if (rustLayered(def) && (!empty(def.tilt) || (def.mode === 'mini' && def.mini === 'tilt'))) out.push(RUST_FEAT_LAYER_TILT);
  if (rustLayered(def) && !empty(def.script)) out.push(RUST_FEAT_LAYER_SCRIPT);
  if (rustLayered(def) && def.mode === 'mini' && def.mini === 'curling') out.push(RUST_FEAT_LAYER_CURLING);
  if (rustLayered(def) && def.mode === 'mini' && def.mini === 'dungeon') out.push(RUST_FEAT_LAYER_DUNGEON);
  if (rustLayered(def) && def.mode === 'mini' && def.mini === 'bossfight') out.push(RUST_FEAT_LAYER_DUNGEON, RUST_FEAT_LAYER_BOSSFIGHT);
  if (rustLayered(def) && def.mode === 'mini' && typeof def.mini === 'string' && RUST_GRAV_LAYER_MINIS.includes(def.mini) && def.mini !== 'bossfight') out.push(RUST_FEAT_LAYER_GRAV_MINIS);
  /* (rs-layers5: Boss fight's side view with layers) */
  if (rustLayered(def) && rustMapGravity(def) > 0 && def.mode === 'mini' && def.mini === 'bossfight') out.push(RUST_FEAT_LAYER_GRAV_BOSS);
  /* (Rally (small ball)) */
  if (def.mode === 'rally' && def.rallyBall === 'small') out.push(RUST_FEAT_RALLY_SMALL);
  if (def.jumps !== undefined && def.jumps !== null) out.push(RUST_FEAT_GRAV_JUMPS);
  if (def.padInstant === true) out.push(RUST_FEAT_PAD_INSTANT);
  /* (portal-route: a routed portal; an empty portalRoute is left out, as by the room) */
  if (isObj(def.portalRoute) && Object.keys(def.portalRoute).length) out.push(RUST_FEAT_PORTAL_ROUTE);
  if (isObj(def.portalRoute) && Object.values(def.portalRoute).includes('player')) out.push(RUST_FEAT_PORTAL_ROUTE_PLAYER);
  if (def.mode === 'rally') out.push(RUST_FEAT_RALLY_CHARGE);
  if (rustMapGravity(def) > 0 && def.mode !== 'mini' && empty(def.shell)) out.push(RUST_FEAT_WALL_JUMP);
  /* (a multi-layer map's pads past the four it took before, tilt switches and kickers: 0d8495e0d) */
  if (rustLayered(def) && Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && (o.kind === 'tilt' || o.kind === 'kicker' || (o.kind === 'item' && !itemPadOk(o, c))))) out.push(RUST_FEAT_LAYER_ITEMS);
  /* (a multi-layer map's free springs, fans, low gravity and flip zones, rails and cannons, on any layer: 13efb26e0) */
  if (rustLayered(def) && Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && typeof o.kind === 'string' && o.kind !== 'kicker' && (RUST_PIECE_OBJS.includes(o.kind) || o.kind === 'cannon'))) out.push(RUST_FEAT_LAYER_PIECES);
  /* (a gravity map with layers: 815f006ec; each piece opened after it on its own feat) */
  if (rustMapGravity(def) > 0 && rustLayered(def)) {
    out.push(RUST_FEAT_LAYER_GRAVITY);
    const layers = (def.layers as J[]).filter(isObj);
    const rowsOf = [def.tiles, ...layers.map((L) => L.tiles)];
    const anyTile = (set: string) => rowsOf.some((rows) => Array.isArray(rows) && rows.some((r) => typeof r === 'string' && chars(r).some((ch) => set.includes(ch))));
    if (['abilities', 'sling', 'tether', 'timedRuns', 'marks'].some((k) => !empty(def[k]))) out.push(RUST_FEAT_LAYER_GRAV_KEYS);
    if (anyTile(RUST_GRAV_LAYER_TILES.pushes) || !empty(def.holes) || layers.some((L) => !empty(L.holes))) out.push(RUST_FEAT_LAYER_GRAV_PUSHES);
    if (anyTile(RUST_GRAV_LAYER_TILES.hazards) || !empty(def.traps) || !empty(def.tracks) || layers.some((L) => !empty(L.traps)) || !empty(def.objects)) out.push(RUST_FEAT_LAYER_GRAV_HAZARDS);
    if (anyTile(RUST_GRAV_LAYER_TILES.pit)) out.push(RUST_FEAT_LAYER_GRAV_PIT);
    if (anyTile(RUST_GRAV_LAYER_TILES.ramps)) out.push(RUST_FEAT_LAYER_GRAV_RAMPS);
    if (['infect', 'trails', 'knock', 'race'].includes(def.mode as string)) out.push(RUST_FEAT_LAYER_GRAV_MODES);
    /* (rs-layers4: a free object past the hazards' and water pools, drawn walls or wall pieces on any floor, Reach the goal) */
    const moreObjs = Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && !(typeof o.kind === 'string' && (c.playedObj.includes(o.kind) || o.kind === 'water')));
    if (moreObjs || [def, ...layers].some((L) => !empty(L.drawn) || !empty(L.shapes)) || rustGoalOn(def)) out.push(RUST_FEAT_LAYER_GRAV_OBJECTS);
  }
  /* (a mini-game's map only a user's map plays: e31063b63) */
  if (def.mode === 'mini') {
    /* (as map_problem reads it: its own game settings aside) */
    const plain: Record<string, J> = { ...def };
    delete plain.game;
    if (!rustMiniBuiltinOk(plain, c) && rustMiniUserOk(plain, c)) out.push(RUST_FEAT_USER_MINIS);
    /* (rs-pieces-1: an arena with a ceiling over a user's map of a game that doesn't own one) */
    if (!empty(def.shell) && typeof def.mini === 'string' && !c.miniMaps[def.mini]?.extra.includes('shell') && !rustMiniBuiltinOk(plain, c) && rustMiniUserOk(plain, c)) out.push(RUST_FEAT_MINI_SHELL);
    /* (tsoff-7: a Skate rink map with a tile of SKATE_SHELL_TILES, custom-skate-tiles) */
    if (def.mini === 'skate' && [def, ...(Array.isArray(def.layers) ? def.layers.filter(isObj) : [])].some((L) => Array.isArray(L.tiles) && L.tiles.some((r) => typeof r === 'string' && chars(r).some((ch) => RUST_SKATE_SHELL_TILES.includes(ch)))) && rustMiniUserOk(plain, c)) out.push(RUST_FEAT_SKATE_TILES);
  }
  /* (Hover and Tilt pads, tilt switches on a map of one floor: 16e483767; free kickers top-down: b8bb67747) */
  if (!rustLayered(def) && Array.isArray(def.objects)) {
    const objs = def.objects.filter(isObj);
    if (objs.some((o) => o.kind === 'tilt' || (o.kind === 'item' && isObj(o.params) && (o.params.it === 'hover' || o.params.it === 'tilt')))) out.push(RUST_FEAT_TILT_ITEMS);
    if (rustMapGravity(def) <= 0 && objs.some((o) => o.kind === 'kicker')) out.push(RUST_FEAT_KICKERS);
  }
  /* (8dee0fb1b: a band on a top-down capture map of one floor (a race's played before, a layered map's on
     custom-layer-bands), and a top-down Hangout map's free objects, map balls and bands) */
  if (rustMapGravity(def) <= 0 && !rustLayered(def) && Array.isArray(def.objects)) {
    const objs = def.objects.filter(isObj);
    if (((def.mode === 'ctf' || def.mode === 'nf') && objs.some((o) => o.kind === 'band')) || (def.mode === 'hang' && objs.some((o) => mapBallOk(o) || freeObjOk(o, c)))) out.push(RUST_FEAT_BANDS);
  }
  /* (timed doors, swap pads and portal exits on a gravity map: 8dee0fb1b) */
  if (rustMapGravity(def) > 0 && Array.isArray(def.tiles) && def.tiles.some((r) => typeof r === 'string' && chars(r).some((ch) => RUST_GRAV_DOORS_TILES.includes(ch)))) out.push(RUST_FEAT_GRAV_DOORS);
  if (rustMapGravity(def) > 0) {
    if (rustHasProps(def)) out.push(RUST_FEAT_GRAV_PROPS);
    if (Array.isArray(def.tiles) && def.tiles.some((r) => typeof r === 'string' && chars(r).some((ch) => RUST_ONEWAY_TILES.includes(ch)))) out.push(RUST_FEAT_GRAV_ONEWAY);
    const objs = Array.isArray(def.objects) ? def.objects.filter(isObj) : [];
    const freeKind = (o: Record<string, J>) => o.kind === 'band' || mapBallOk(o) || freeObjOk(o, c);
    /* (bands on a flag map; the free kinds on another mode's map; a race's free objects past bands and hazards) */
    const flag = def.mode === 'ctf' || def.mode === 'nf';
    if ((flag && objs.some((o) => o.kind === 'band')) || (['infect', 'trails', 'egg', 'disc', 'race'].includes(def.mode as string) && objs.some(freeKind)) || (def.mode === 'race' && objs.some((o) => o.kind !== 'band' && !(typeof o.kind === 'string' && c.playedObj.includes(o.kind))))) out.push(RUST_FEAT_GRAV_PROPS);
    if ((def.mode === 'rally' || def.mode === 'knock') && objs.some(freeKind)) out.push(RUST_FEAT_HANG);
  }
  /* (a props map of one floor holding a tile or free object kept out before: f9deff976) */
  if (rustHasProps(def) && !rustLayered(def)) {
    const no = (Array.isArray(def.tiles) && def.tiles.some((r) => typeof r === 'string' && chars(r).some((ch) => RUST_PROPS_PIECE_TILES.includes(ch)))) || (Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && typeof o.kind === 'string' && [...RUST_PROPS_PIECE_OBJS, 'band'].includes(o.kind)));
    if (no && def.mode !== 'mini') out.push(RUST_FEAT_PROPS_PIECES);
  }
  /* (rs-lprops: a multi-layer props map holding one of them on any floor; a gravity map with layers holding props) */
  if (rustHasProps(def) && rustLayered(def)) {
    const pieceRows = (rows: J) => Array.isArray(rows) && rows.some((r) => typeof r === 'string' && chars(r).some((ch) => RUST_PROPS_PIECE_TILES.includes(ch)));
    const no = pieceRows(def.tiles) || (def.layers as J[]).some((L) => isObj(L) && pieceRows(L.tiles)) || (Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && typeof o.kind === 'string' && RUST_PROPS_PIECE_OBJS.includes(o.kind)));
    if (no) out.push(RUST_FEAT_LAYER_PROPS_PIECES);
    if (rustMapGravity(def) > 0) out.push(RUST_FEAT_LAYER_GRAV_PROPS);
  }
  /* (a gravity map's hazards, free objects and pieces: 5f1b2e8a4, 18a2ee333, e58383ff7) */
  if (rustMapGravity(def) > 0) {
    const objs = Array.isArray(def.objects) ? def.objects.filter(isObj) : [];
    if ((Array.isArray(def.tiles) && def.tiles.some((r) => typeof r === 'string' && chars(r).some((ch) => RUST_GRAV_HAZARD_TILES.includes(ch)))) || objs.some((o) => typeof o.kind === 'string' && c.playedObj.includes(o.kind))) out.push(RUST_FEAT_GRAV_HAZARDS);
    if (objs.some((o) => o.kind === 'item' || o.kind === 'ball' || freeObjOk(o, c))) out.push(RUST_FEAT_GRAV_OBJECTS);
    if (objs.some((o) => typeof o.kind === 'string' && RUST_GRAV_PIECE_OBJS.includes(o.kind))) out.push(RUST_FEAT_GRAV_FREE_PIECES);
  }
  /* (rust-gaps-1 to -9: only what older builds refused asks the new feats) */
  {
    const g = rustMapGravity(def) > 0, layered = rustLayered(def), mode = def.mode, mini = mode === 'mini';
    const objs = Array.isArray(def.objects) ? def.objects.filter(isObj) : [];
    const goal = rustGoalOn(def), flag = mode === 'ctf' || mode === 'nf';
    const others = ['egg', 'disc', 'rally', 'infect', 'trails', 'knock'];
    const freeKind = (o: Record<string, J>) => freeObjOk(o, c) || o.kind === 'band';
    const rows = Array.isArray(def.tiles) ? def.tiles.filter((r): r is string => typeof r === 'string') : [];
    const anyTile = (set: string, skip = '') => rows.some((r) => chars(r).some((ch) => set.includes(ch) && !skip.includes(ch)));
    /* (rust-gaps-1: free objects and bands on another mode's map or a goal map; a race's free kinds, item pads and props) */
    if ((!g && typeof mode === 'string' && others.includes(mode) && objs.some(freeKind)) || (goal && objs.some(freeKind)) || (!g && mode === 'race' && objs.some((o) => freeObjOk(o, c) || itemPadOk(o, c) || movOf(o))) || (g && mode === 'race' && objs.some(movOf))) out.push(RUST_FEAT_MODE_OBJECTS);
    /* (rust-gaps-3: map balls on another mode's top-down map, a race's or a goal map's; and on a gravity map of another
       mode, which older builds took but played wrongly) */
    if (objs.some((o) => o.kind === 'ball') && ((!g && typeof mode === 'string' && [...others, 'race'].includes(mode)) || goal || gravFreeMode(def))) out.push(RUST_FEAT_MODE_BALLS);
    /* (rust-gaps-2: stairs on a map of one floor, the egg's tile and Rally's ball on another mode's gravity map; marks past
       the ones each map took; Jumping on another mode's top-down map; fields only another mode reads; the gravity pieces'
       objects top-down; an object on a layer the map lacks; a race's spawn weights) */
    const oldMark = (m: J) => isObj(m) && (goal ? (m.k === 'goal' || m.k === 'coin') && Object.keys(m).every((k) => ['k', 'x', 'y', 'w', 'h'].includes(k)) : m.k === 'boost' || m.k === 'boostbig' || (flag && typeof m.k === 'string' && RUST_FLAG_MARKS.includes(m.k)));
    const keysNew = !mini && ((!g && !layered && anyTile(RUST_STAIRS_TILES)) || (g && anyTile(RUST_GRAV_STAIRS_TILES, (mode === 'rally' ? 'Q' : '') + (mode === 'egg' || mode === 'disc' ? 'e' : ''))) || (Array.isArray(def.marks) && def.marks.some((m) => !oldMark(m))) || (!g && !empty(def.jump) && !flag && mode !== 'hang') || (!empty(def.race) && mode !== 'race') || (!empty(def.goal) && !flag) || (!empty(def.sumo) && mode !== 'knock') || (!g && !layered && objs.some((o) => typeof o.kind === 'string' && RUST_PIECE_OBJS.includes(o.kind))) || objs.some((o) => droppedObj(o, nLayers(def), c)) || (mode === 'race' && isObj(def.spawnAll) && Object.keys(def.spawnAll).some((k) => k !== 'r')));
    if (keysNew) out.push(RUST_FEAT_MAP_KEYS);
    /* (rust-gaps-6 to -9: a player's home, the floor's tilt, free cannons, a ceiling on a top-down map past Hangout) */
    if (!mini && !empty(def.place)) out.push(RUST_FEAT_PLACE_MAPS);
    if (!mini && !empty(def.tilt)) out.push(RUST_FEAT_TILT_MAPS);
    if (!layered && objs.some((o) => o.kind === 'cannon')) out.push(RUST_FEAT_FREE_CANNONS);
    if (!mini && !g && mode !== 'hang' && !empty(def.shell)) out.push(RUST_FEAT_SHELL_MAPS);
    /* (rust-gaps-10: a ceiling on a gravity map, Hangout's aside; a Race map's own race timed runs) */
    if (!mini && g && mode !== 'hang' && !empty(def.shell)) out.push(RUST_FEAT_SHELL_GRAVITY);
    if (mode === 'race' && isObj(def.timedRuns) && def.timedRuns.kind === 'race') out.push(RUST_FEAT_RACE_RUNS);
  }
  /* (a gravity map's own abilities: abilities.rs, f4a2f6501) */
  if (rustMapGravity(def) > 0 && truthy(def.abilities)) out.push(RUST_FEAT_GRAV_ABILITIES);
  /* (rotating and unclaimed orbs, purules.rs; Team sling, teammech.rs; Tethers, tether.rs: 8c997902f) */
  if (!empty(def.puRotate) || !empty(def.puReroll)) out.push(RUST_FEAT_ORBS);
  if (!empty(def.sling)) out.push(RUST_FEAT_SLING);
  if (!empty(def.tether)) out.push(RUST_FEAT_TETHER);
  /* (fd7449444: a map's own rules, any at all (they kept a map out before, cleaned or not); on a capture the flag or
     neutral flag map Jump on the ground, course timed runs, and marks past boost pads (a Reach the goal map's goals and
     coins played before)) */
  if (isObj(def.game) && isObj(def.game.rules) && Object.keys(def.game.rules).length) out.push(RUST_FEAT_MAP_RULES);
  if (def.mode === 'ctf' || def.mode === 'nf') {
    const newMarks = !rustGoalOn(def) && Array.isArray(def.marks) && def.marks.some((m) => !(isObj(m) && (m.k === 'boost' || m.k === 'boostbig')));
    if (newMarks || (rustMapGravity(def) <= 0 && !empty(def.jump)) || !empty(def.timedRuns)) out.push(RUST_FEAT_MAP_RULES);
  }
  /* (Cannon wars: mini9.rs, 72c4f9fc3) */
  if (def.mode === 'mini' && def.mini === 'cannons') out.push(RUST_FEAT_CANNONS);
  /* (a gravity map's water, sand, cannons and ball pit: gwet.rs, cannon.rs, pit.rs, fcc10602a) */
  if (rustMapGravity(def) > 0 && Array.isArray(def.tiles) && def.tiles.some((r) => typeof r === 'string' && chars(r).some((ch) => RUST_GRAV_WATER_TILES.includes(ch)))) out.push(RUST_FEAT_GRAV_WATER);
  /* (a gravity map's pieces: gpieces.rs, 6cd0d0cd0) */
  if (rustMapGravity(def) > 0 && Array.isArray(def.tiles) && def.tiles.some((r) => typeof r === 'string' && chars(r).some((ch) => RUST_GRAV_PIECES_TILES.includes(ch)))) out.push(RUST_FEAT_GRAV_PIECES);
  /* (Box movement: boxy.rs, 4f931c157) */
  if (def.gravityStyle === 'box') out.push(RUST_FEAT_GRAVITY_BOX);
  /* (a gravity map's tiles of gravity-2, or its Jumping setting let through: 6038efde2) */
  if (rustMapGravity(def) > 0 && (!empty(def.jump) || (Array.isArray(def.tiles) && def.tiles.some((r) => typeof r === 'string' && chars(r).some((ch) => RUST_GRAV2_TILES.includes(ch)))))) out.push(RUST_FEAT_GRAVITY2);
  /* (Boost, the map's or its boost pads: boost.rs; item pads: items.rs) */
  if (!empty(def.boost) || !empty(def.boostInf) || (Array.isArray(def.marks) && def.marks.some((m) => isObj(m) && (m.k === 'boost' || m.k === 'boostbig')))) out.push(RUST_FEAT_BOOST);
  if (hasItemPads(def)) out.push(RUST_FEAT_ITEMS);
  /* (the hazards: their tiles, settings, tracks and objects, traps.rs) */
  const rows = Array.isArray(def.tiles) ? def.tiles.filter((r): r is string => typeof r === 'string') : [];
  if (rows.some((r) => chars(r).some((ch) => HAZARD_TILES.includes(ch))) || !empty(def.traps) || !empty(def.tracks) || (Array.isArray(def.objects) && def.objects.some((o) => isObj(o) && typeof o.kind === 'string' && c.playedObj.includes(o.kind)))) out.push(RUST_FEAT_HAZARDS);
  const sm = spikeModes(def);
  if (sm.retract) out.push(RUST_FEAT_SPIKE_RETRACT);
  if (sm.hit) out.push(RUST_FEAT_SWITCH_HIT);
  if (!empty(def.collisions) || !empty(def.tagging)) out.push(RUST_FEAT_BALLS);
  const script = typeof def.script === 'string' && def.script.trim() ? compileScript(def.script).prog : null;
  const gives = script ? scriptGives(script as never).filter((k): k is string => typeof k === 'string') : [];
  /* (a gravity map's own five come with gravity, not custom-powers) */
  const past = (k: string) => !RUST_BASE_PU.includes(k) && !c.gravityPu.includes(k);
  if (!empty(def.puMystery) || rustCustomPu(def, c).some(past) || gives.some(past)) out.push(RUST_FEAT_POWERS);
  /* (Rocket and Spin dash, from the map's pool or its script: spinrocket.rs) */
  for (const f of rustPuFeats([...rustCustomPu(def, c), ...gives])) out.push(f);
  return out;
}

/* the 1013 close a Rust room gives a custom game it can't play, as the page passes it back (client.ts gotoHost cfwhy:
   "<code> <reason>"): its reason, or null for any other close */
export function rustMapRefusal(cfwhy: string): RustMapWhy | null {
  const m = /^1013 (map [a-z ]{1,40})$/.exec(cfwhy.trim());
  return m && (RUST_MAP_WHYS as readonly string[]).includes(m[1]) ? (m[1] as RustMapWhy) : null;
}

/* a page back from a custom game's Rust room that closed with "1013 map engine" (custom.rs floor_gap at creation): the
   game is refused with FLOOR_GAP_COPY, never moved (worker.ts nobox path; scripts/floor-gap-test.ts) */
export const floorGapRefusal = (was: { rust?: unknown; custom?: unknown } | undefined, cfwhy: string): boolean => !!was?.rust && !!was.custom && rustMapRefusal(cfwhy) === 'map engine';

/* a custom game's, cup match's or scrim's code as tickets name it (hostTicket.ts, server-rs ticket.rs is_code) */
export const isRoomCode = (s: string) => /^[a-z0-9]{3,12}$/.test(s);

/* ---------- the degrade (MODES-PACK §0) ---------- */

/* When a server lacks a feature, the site strips that one thing from the setup and plays the rest: a feat's strip and
   what the lobby says is missing ("Playing without <what> (needs a server update)"). A feat not listed here still
   refuses as before. */
type Setup = { map: Record<string, J>; settings: Record<string, J> };
/* a rule taken off a setup: the host's rules and the map's own game.rules (settings may be null) */
function dropRule(s: Setup, key: string): Setup {
  const off = (r: Record<string, J>) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== key));
  const g = s.map.game;
  const game = isObj(g) && isObj(g.rules) && key in g.rules ? { ...g, rules: off(g.rules) } : g;
  const set = isObj(s.settings) && isObj(s.settings.rules) && key in s.settings.rules ? { ...s.settings, rules: off(s.settings.rules) } : s.settings;
  return { map: game === g ? s.map : { ...s.map, game }, settings: set };
}
/* (keep: nothing to take off, the server just plays without it; applied only once no other strip is left, since another's
   strip may drop the need: hold to turn off, no mode default) */
export const RUST_DEGRADE: Readonly<Record<string, { what: string; strip: (s: Setup) => Setup; keep?: boolean }>> = {
  /* (an old server plays collisions on) */
  [RUST_FEAT_MODE_COLLIDE]: { what: 'balls passing through', strip: (s) => s, keep: true },
  /* (an old server plays touch to turn with the map's collisions) */
  [RUST_FEAT_INFECT_HOLD]: { what: 'hold to turn', strip: (s) => dropRule(s, 'infectHold') },
  /* (an old server drops the rule: timers allowed, each player's own switch) */
  [RUST_FEAT_TIMERS]: { what: 'the respawn timers switch', strip: (s) => dropRule(s, 'respawnTimers') },
  /* (an old server refuses the map key and drops the rule: the map without its default, ground and layers, and the rule,
     the host's and the map's own game.rules) */
  [RUST_FEAT_STOMP]: {
    what: 'Stomp',
    strip: (s) => {
      const layers = Array.isArray(s.map.layers) ? (s.map.layers as J[]) : null;
      const inLayers = !!layers && layers.some((l) => isObj(l) && l.stomp !== undefined);
      const { stomp: _s, ...map } = s.map;
      if (inLayers) map.layers = layers!.map((l) => (isObj(l) && l.stomp !== undefined ? Object.fromEntries(Object.entries(l).filter(([k]) => k !== 'stomp')) : l)) as J;
      return dropRule({ map: s.map.stomp === undefined && !inLayers ? s.map : map, settings: s.settings }, 'stomp');
    },
  },
  [RUST_FEAT_MINI_BUILDER]: {
    what: 'the Builder',
    strip: (s) => {
      if (s.map.mode !== 'mini' || s.map.mini !== 'builder') return s;
      const marks = (Array.isArray(s.map.marks) ? (s.map.marks as J[]) : []).flatMap((m) => (isObj(m) && m.k === 'prize' ? [{ ...m, k: 'coin' }] : isObj(m) && m.k === 'nobuild' ? [] : [m]));
      const { mini: _mini, ...rest } = s.map;
      return { map: { ...rest, mode: 'ctf', goal: { clear: 'coins' }, marks }, settings: s.settings };
    },
  },
  /* (an old server: 2 jumps, pads on their own timers; the map key off, which such a build refuses) */
  [RUST_FEAT_GRAV_JUMPS]: { what: 'the jump count', strip: (s) => dropMapKey(s, 'jumps') },
  [RUST_FEAT_PAD_INSTANT]: { what: 'instant pads', strip: (s) => dropMapKey(s, 'padInstant') },
};
/* (RUST_DEGRADE's rows that only take a map key off: the 14a options, worker.ts tries them alone and together) */
export const RUST_DEGRADE_MAP_OPTS: readonly string[] = [RUST_FEAT_GRAV_JUMPS, RUST_FEAT_PAD_INSTANT];
function dropMapKey(s: Setup, key: string): Setup {
  if (!(key in s.map)) return s;
  const { [key]: _k, ...map } = s.map;
  return { map, settings: s.settings };
}
export const degradeLine = (what: string) => `Playing without ${what} (needs a server update)`;
/* the setup with every missing feat that has a strip taken off, and what each took; the feats still missing (none: it
   plays) come from rustCustomNeeds on the stripped setup */
export function rustDegrade(setup: Setup, feats: readonly string[]): { setup: Setup; without: string[]; needs: RustCustomNeeds } {
  let cur = setup;
  const without: string[] = [];
  for (let i = 0; i < 8; i++) {
    const needs = rustCustomNeeds({ kind: 'custom', map: cur.map, settings: cur.settings });
    if ('why' in needs) return { setup: cur, without, needs };
    const miss = needs.feats.filter((f) => !feats.includes(f) && RUST_DEGRADE[f] && !without.includes(RUST_DEGRADE[f].what));
    if (!miss.length) return { setup: cur, without, needs };
    /* (one strip a round, a real one first) */
    const f = miss.find((x) => !RUST_DEGRADE[x].keep) ?? miss[0];
    cur = RUST_DEGRADE[f].strip(cur);
    without.push(RUST_DEGRADE[f].what);
  }
  return { setup: cur, without, needs: rustCustomNeeds({ kind: 'custom', map: cur.map, settings: cur.settings }) };
}
