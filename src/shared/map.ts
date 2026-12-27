import { PHYS, POWERUPS, TEAM_BLUE, TEAM_RED, TICK_RATE, TIMING, otherTeam, type PowerupKind, type Team } from './constants';
import { MAP_SIDE_LIMIT, mapLimitProblem } from './mapLimits';
import { CANNON_SPIN_LIVE } from './cannonSpinLive';
import { DRAWN_MAX, cadBudget, drawnCells, drawnProblem, placePieces, resolveDrawn, type DrawnWall, type PlacedPiece } from './wallShapes';
import { CAD_MAP_PTS, type FlatWall } from './cad';
import { OBJ_MAX, OBJ_TOUCH, buildObjIndex, objFeatures, objPortalPairs, objWallCells, type MapObject, type ObjIndex } from './objects';
import { knockNeeds } from './knock';
import { CRUMBLE_CHAR, LASER_CHAR, TRAP_CHAR, buildTraps, crumbleFeatures, type TrapIx, type TrapOpt } from './traps';
import { TRACK_MAX, TRACK_PTS, type Track } from './movers';
import type { Contraption } from './simData/contraptions';
import { fixedDrawn, fixedDrawnOf } from './movable';
import { defHasPit, pitCap, pitWanted } from './pit';
import type { RaceCourse } from './modes';
import type { MapAbilities } from './abilitySets';
import type { ModeMark } from './minis/marks';
import { DECOR_LOOKALIKE, DECOR_Q, artProblem, cleanDecor, type DecorItem, type MapArt } from './mapArt';
import { cleanTags } from './mapTags';
import { terrainErrors } from './terrain';
import { scriptErrors } from './mapScript';
import { mapPowerupsProblem } from './mapPowerups';
import type { MapGame } from './mapGame';
import { MODE_LABEL, type MapMode } from './mapModes';
import type { ShellDef } from './simData/shell';
import { goalCellsOf, goalFieldErrors, goalNeeds, goalOn, type MapGoal } from './goal';
import { SPIKE_SWITCH_LIVE } from './spikeSwitchLive';
import { TEAM_PORTALS, TEAM_PORTALS_LIVE } from './teamPortalsLive';

/* race, hang, infect, trails, disc: the first wave of new modes (shared/modes.ts) */
export interface TimedRuns {
  kind: 'course' | 'race';
  sizes?: (1 | 2 | 3 | 4)[];
  field?: 'solo' | 'any';
}
/* (MapMode and MODE_LABEL live in mapModes.ts, so pages can name a mode without this file) */
export { MODE_LABEL, type MapMode } from './mapModes';
const MAP_MODES = Object.keys(MODE_LABEL) as MapMode[];

export interface MapDef {
  id: string;
  name: string;
  author: string;
  mode: MapMode;
  /* Downward gravity in tiles/s². 0 or missing = top-down. */
  gravity?: number;
  description?: string;
  tiles: string[];
  links?: { button: MapCell; targets: MapCell[] }[];
  portals?: [MapCell, MapCell][];
  /* one-way trips: [portal, the tile it sends you to]. A portal listed more than once picks one of its trips at random
     on each use, by weight (oneWayWeight, by "px,py>ex,ey"; missing = 1). */
  oneWay?: [MapCell, MapCell][];
  oneWayWeight?: Record<string, number>;
  /* how a portal with 2 to 8 one-way trips picks one, by the portal's "x,y" (ground only; missing = by weight):
     team (exit team - 1, wrapping) or turn (each trip the next). portalroute.rs */
  portalRoute?: Record<string, PortalRoute>;
  /* signs: a note on a floor tile, by "x,y", shown in a banner when a ball rolls over it (up to SIGN_MAX characters) */
  signs?: Record<string, string>;
  doors?: import('./world').Door[];
  /* black and white holes' own strength, by "x,y": k scales the pull or push (0.25 to 3, missing = 1); r is how far
     it reaches, in tiles (one of HOLE_RADII; missing = the game's holeRadius) */
  holes?: Record<string, { k?: number; r?: number; push?: boolean }>;
  /* conveyors' own speed, by "x,y": a multiple of the game's conveyor push, and so of how fast a belt carries a
     resting ball (one of CONVEYOR_SPEEDS; missing = 1) */
  conveyorSpeed?: Record<string, number>;
  /* the team a tile belongs to, by "x,y" (1 red, 2 blue, 3 green, 4 gold): on a conveyor (tile or free strip: its own
     `team`) it makes a team conveyor that only moves that team's balls, drawn in its color; on a team tile (spawns,
     team boosts, speed tiles, end zones) 3 or 4 makes it green's or gold's (4-team maps, shared/fourTeams.ts);
     on a portal it makes a team portal that takes only that team's balls (shared/teamPortalsLive.ts) */
  tileTeam?: Record<string, number>;
  /* bumpers' own kick, by "x,y": a multiple of the game's bumper kick (one of BUMPER_KICKS; missing = 1) */
  bumperKick?: Record<string, number>;
  /* walls and corners made of a material, by "x,y" (square tiles of one can also use = ~ & $; metal has no tile) */
  wallMat?: Record<string, 'rubber' | 'cushion' | 'sticky' | 'slick' | 'metal' | 'bouncy'>;
  /* how hard bouncy walls (wallMat 'bouncy') push back: the speed out over the speed in, 1 to 2 (missing: BOUNCY.def).
     One for the whole map. */
  bouncy?: number;
  /* loops, cannons, springs and fans, by "x,y" (shared/pieces.ts): dir is a cannon's first aim in eighths of a turn
     from → going clockwise (missing = up), size a loop's size in tiles (7 or 9; missing = 7). The gravity pieces: dir is
     a rail's or kicker's way, len a rail's length, k a low-gravity zone's share, a rail's drag or a magnet's pull */
  pieceOpts?: Record<string, { dir?: number; size?: number; k?: number; len?: number; post?: number; col?: number; rim?: number }>;
  /* curved and bigger wall pieces (wallShapes.ts), by their top-left cell "x,y": "id:turns" or "id:turns:material".
     Their cells hold '#' where they have any wall, so tools that don't know them see plain wall. */
  shapes?: Record<string, string>;
  /* walls drawn freehand or point by point (wallShapes.ts DrawnWall): closed ones are solid, open ones are lines */
  drawn?: DrawnWall[];
  place?: { w: number; h: number; items: [string, number, number][]; pets?: { key: string; name?: string; lv?: number }[]; by?: string; yard?: { w: number; h: number; items: [string, number, number][] } };
  wallStyle?: Record<string, string>;
  portalRest?: Record<string, number>;
  /* boosts, bombs and powerups that set their own timer, by "x,y": seconds until it comes back (0: at once), or -1:
     once per game. Missing = the game's own timer. */
  tileRest?: Record<string, number>;
  puPick?: Record<string, string[]>;
  puPickAll?: string[];
  /* rotating powerup orbs, by "x,y": every this many seconds (PU_ROTATE_SECS, 5 to 30) the orb's powerup turns to the
     next of its picks (puPick, else every one the game allows), off the game clock (shared/puRotate.ts) */
  puRotate?: Record<string, number>;
  puReroll?: boolean;
  /* the 2D minimap (shared/minimap.ts) unless the game's host or the player picks otherwise: true on, false off.
     Missing = the mode's own (on in Race and Reach the goal). */
  minimap?: boolean;
  /* chat bubbles over balls (shared/chatBubbles.ts) unless a custom game's host picks otherwise: true on, false off.
     Missing = the mode's own (on in Hangout). */
  chatBubbles?: boolean;
  /* buttons, by "x,y": seconds a button stays pressed after the last ball leaves it (0: lets go at once), or below 0:
     stays pressed for the rest of the game once pressed. buttonHoldAll is every button's unless it sets its own. */
  buttonHold?: Record<string, number>;
  buttonHoldAll?: number;
  /* spawn tiles (r, b), by "x,y": r is how far from the tile a ball can appear (0: on the tile), w how often that
     spawn is picked against the team's others (1 = as often). spawnAll is every spawn tile's unless it sets its own. */
  spawnOpts?: Record<string, { r?: number; w?: number }>;
  spawnAll?: { r?: number; w?: number };
  /* every portal's rest in seconds unless it sets its own (portalRest) */
  portalRestAll?: number;
  /* spawn areas: a team respawns anywhere clear within r tiles of (x, y), whatever tile is there */
  spawnZones?: { team: 1 | 2; x: number; y: number; r: number }[];
  scoreIn?: 'theirs' | 'own';
  /* how the floor is painted, whatever the pack: 'field' is a football field (mown grass stripes, yard lines, hash
     marks and goalposts between the two end zones). Missing = the pack's own floor. */
  floor?: 'field';
  /* gravity maps: whose checkpoints (c) are they. 'player' (the default): each player unlocks their own. 'team': one
     player reaching a checkpoint unlocks it for the whole team. */
  checkpoints?: 'player' | 'team';
  /* gravity maps: when you pop, pick which checkpoint you've reached to come back at (click it or press its number);
     the newest unless you pick */
  checkpointPick?: boolean;
  /* hold-time win (shared/holdWin.ts): 1 the longest hold wins at the buzzer, 2 also wins outright past half the clock.
     OFM maps carry it, so their public rooms play it as the normal game; a custom game's holdWin rule overrides it.
     Neutral flag maps with it need no end zones. */
  holdWin?: 1 | 2;
  /* Reach the goal (shared/goal.ts): touching a Goal piece beats the map; no flags needed. Missing = the mode's own win. */
  goal?: MapGoal;
  /* author tags (shared/mapTags.ts): curated ones and up to 3 short custom ones; search adds the map's auto tags */
  tags?: string[];
  /* gravity maps: 'nimble' is platformer movement (constants.ts NIMBLE: quick starts and stops, high jumps and short
     hops, coyote time, jump buffering); 'box' is Box movement (shared/boxy.ts: a small box that never rolls, with
     tighter platformer controls and a wall jump); missing is the usual rolling gravity */
  gravityStyle?: 'nimble' | 'box';
  /* gravity maps: false switches wall jump off (shared/wallJump.ts: on by default; a custom game's host may pick) */
  wallJump?: boolean;
  /* gravity maps, rolling gravity (not Nimble or Box movement): jumps before landing, the ground jump included, 0 to 5,
     or -1 for no limit (server-rs gravity.rs, grav-jumps). Missing: 2, the ground jump and one air jump. Triple Jump
     adds one air jump. */
  jumps?: number;
  /* true: boosts, bombs and powerups with no timer of their own (tileRest) come back at once; each ball sets a boost
     or bomb off once until it leaves it (server-rs pads.rs, pad-instant). */
  padInstant?: true;
  /* gravity maps: how many times as far each way the view shows (1 to 2; missing: 1, the fair view). Players in custom
     games may pick a closer one (shared/boxy.ts sideZoom). */
  viewZoom?: number;
  /* Tethers (shared/tether.ts) on this map unless the game's host picks otherwise: 'optional' (the Tether key ropes
     you to a teammate) or 'locked' (teammates are roped in pairs). Missing = off. */
  tether?: 'optional' | 'locked';
  /* Team sling (shared/teamMech.ts) on this map unless the game's host picks otherwise: the Sling key launches the
     teammate you're touching. Missing = off. */
  sling?: boolean;
  classic?: true;
  /* Abilities (shared/abilities.ts) on this map unless the game's host picks otherwise: the set ('grapple',
     'grapple+heavy', 'thrusters', 'arrows'...), Deadly arrows, thruster fuel. Missing = none. Custom games only. */
  abilities?: MapAbilities;
  /* Mini games (shared/ballRules.ts), unless the game's host picks otherwise: balls pass through each other ('off'),
     teammates do ('team') or enemies do ('enemy'); tagging false: touching an enemy never pops anyone. Missing = as
     always. Public games never play a map that sets either. */
  collisions?: 'off' | 'team' | 'enemy';
  tagging?: boolean;
  /* Stomp (server-rs stomp.rs), gravity maps only, unless the game's host picks otherwise: landing on an enemy pops it (1)
     or stuns it (2, Bounce only). Missing = off. Custom games only. */
  stomp?: 1 | 2;
  /* Mystery powerups (shared/puMystery.ts) unless the game's host picks otherwise: every orb is a "?" until someone
     grabs it. Missing = shown. Public games always show them. */
  puMystery?: boolean;
  powerups?: PowerupKind[];
  /* where an imported map came from, and who made it */
  source?: { from: string; author: string; url?: string };
  /* Multi-layer maps (shared/mapLayers.ts): extra layers above the ground (the ground is `tiles` and the fields above),
     up to MAX_LAYERS - 1. layers[0] is layer 1, and so on; a ball's floor (layers.ts) is its layer's number. Each has a
     grid the ground's size and its own per-tile settings by "x,y" (LAYER_FIELDS). A 'floor' is stacked over the layer
     below it (bridges, tunnels, more stories: other floors show faded); a 'plane' is a parallel copy of the play area
     you only see from inside. Stairs ({ } ! ;) on layer n lead to layer n + 1; portals and links reach any layer by a
     third number in their cells ([x, y, layer]; missing = the ground). */
  layers?: MapLayer[];
  /* Free objects (shared/objects.ts): pieces placed anywhere, at any angle, off the grid, in tile coordinates. Each
     says its layer itself. Additive: a map without them plays as it always has. */
  objects?: MapObject[];
  /* The hazards pack (shared/traps.ts): each hazard tile's settings by "x,y" (lasers, spike traps, saws, crushers,
     crumbling floors; a layer has its own). Missing = the defaults. */
  traps?: Record<string, TrapOpt>;
  /* tracks (shared/movers.ts): paths that saws, lasers, platforms and moving floors ride */
  tracks?: Track[];
  /* Contraptions (shared/contraptions.ts): spinning walls, pendulums, gears, turnstiles, see-saws, doors, sliders,
     crates, trampolines, rope bridges and glass, each on its own anchor. Additive: a map without them plays as before.
     On a multi-layer map each says its layer; crates go up and down stairs. */
  contraptions?: Contraption[];
  /* Race maps (shared/modes.ts RaceCourse): the start and finish line, then the checkpoints in order */
  race?: RaceCourse;
  /* Timed runs (shared/runs.ts): records on this map. 'course': a run from the spawn to the capture (or the finish),
     timed by the server, with boards, ghosts and the bell; sizes: the team sizes with a board (1 solo, 2 duo, 3 trio,
     4 quad; missing = solo). 'race' (Race maps): best lap and best race boards; field 'any' counts laps raced with
     others, else only solo time trials. Missing: built-in and generated maps keep their own; a published map has none. */
  timedRuns?: TimedRuns;
  /* Mini-game maps (mode 'mini', shared/minis): which game it plays */
  mini?: string;
  /* Jumping (shared/air.ts HOP): on a top-down map, the action key hops you over holes, spikes and low walls when you
     hold no action powerup. Missing = off (Space only uses powerups, as always). */
  jump?: boolean;
  /* Knockout's Sumo style (shared/knock.ts): one ring, Heavy only, short rounds, best of 5. Missing = Knockout. */
  sumo?: boolean;
  /* Rally's ball (shared/kick.ts RALLY_SMALL): 'small' plays Rally (small ball), a ball about a player's size and
     weight. Missing = the big ball. */
  rallyBall?: 'small';
  /* Boost (shared/boost.ts): a meter you spend to speed up past top speed, refilled by boost pads (marks 'boost' and
     'boostbig'). Missing = off. A custom game's Boost rule overrides it. */
  boost?: boolean;
  /* with Boost on, the meter never runs down (shared/boost.ts boostStep; Skate rink). Missing = the usual meter. */
  boostInf?: boolean;
  /* Terrain (shared/terrain.ts): smooth hills, bowls and banks on a top-down map, a height level per tile corner,
     (h + 1) rows of (w + 1) characters '0'-'z' (a quarter tile each). Missing = flat, as always. */
  terrain?: string[];
  /* An enclosed arena (shared/shell.ts): walls that curve up from the floor, tall, and curve over into a ceiling, with
     goal mouths cut into the ends. Balls ride it in 3D. Built-in maps only (Boostball's Skyvault). Missing = none. */
  shell?: ShellDef;
  /* The view the map is best in (client game/view3d/modeView.ts): played in it on entering unless the player set their
     own view, or plays on Low or a stepped-down Auto. Missing = the player's view. */
  view?: '2d' | 'top' | 'tilted' | 'chase' | 'first' | 'manual';
  /* Mode pieces (shared/minis/marks.ts): spots a mini-game reads (the hill, ball spots, targets, a hoop...) */
  marks?: ModeMark[];
  /* Tilt maze (shared/minis/tilt.ts): the floor tilts a new way every `every` seconds, in `order` (d, l, u, r) */
  tilt?: { every: number; order?: string };
  art?: MapArt;
  /* The map's own custom-game settings (shared/mapGame.ts): time, caps, team size, bots, rules. A private game takes
     them when it moves to this map; public games never read them. */
  game?: MapGame;
  /* Map scripts (shared/mapScript.ts): the map's program, run by the server in every game on it. Missing = none. */
  script?: string;
}

/* A cell on some layer: [x, y] on the ground, [x, y, layer] on another (portals, one-way trips and links). */
export type MapCell = [number, number] & { 2?: number };
/* a cell on layer l (the ground's has no third number, as maps have always saved it) */
export const mapCell = (x: number, y: number, l = 0): MapCell => (l ? ([x, y, l] as unknown as MapCell) : [x, y]);
/* the per-tile settings each layer keeps its own of (the ground's are MapDef's own) */
export const LAYER_FIELDS = ['signs', 'holes', 'conveyorSpeed', 'tileTeam', 'bumperKick', 'wallMat', 'pieceOpts', 'shapes', 'drawn', 'wallStyle', 'portalRest', 'tileRest', 'puPick', 'puRotate', 'buttonHold', 'spawnOpts', 'traps'] as const;
/* how often a rotating powerup orb can turn (MapDef.puRotate), in seconds */
export const PU_ROTATE_SECS = [5, 8, 10, 15, 20, 30] as const;
type LayerField = (typeof LAYER_FIELDS)[number];
export type MapLayer = { kind: 'floor' | 'plane'; name?: string; tiles: string[] } & Partial<Pick<MapDef, LayerField>>;

export const NEUTRAL_SPEED = '±';
/* tip: a short line shown in the editor's tooltip, when the name alone doesn't say what it does */
export const LEGEND: Record<string, { name: string; group: string; tip: string }> = {
  '.': { name: 'Floor', group: 'Basics', tip: 'Plain ground to roll on.' },
  ' ': { name: 'Empty space', group: 'Basics', tip: 'Floor you see the background through.' },
  '#': { name: 'Wall', group: 'Basics', tip: 'Stops you. You bounce off it a little.' },
  '=': { name: 'Rubber wall', group: 'Basics', tip: 'A wall that bounces you back with most of your speed.' },
  '7': { name: 'Wall corner ◤', group: 'Basics', tip: 'A wall cut on the diagonal. You glance off its slope.' },
  '9': { name: 'Wall corner ◥', group: 'Basics', tip: 'A wall cut on the diagonal. You glance off its slope.' },
  '1': { name: 'Wall corner ◣', group: 'Basics', tip: 'A wall cut on the diagonal. You glance off its slope.' },
  '3': { name: 'Wall corner ◢', group: 'Basics', tip: 'A wall cut on the diagonal. You glance off its slope.' },
  '~': { name: 'Cushion wall', group: 'Basics', tip: 'Stops you dead. No bounce.' },
  /* a hurdle (shared/air.ts HOP): solid on the ground, cleared by a jump or a ramp */
  _: { name: 'Low wall', group: 'Basics', tip: 'A hurdle. Rolling, it stops you; jump or fly over it (maps with Jumping on).' },
  '&': { name: 'Sticky wall', group: 'Basics', tip: 'Holds on to you. Pull away and it snaps off; on gravity maps you cling to it.' },
  $: { name: 'Slick sticky wall', group: 'Basics', tip: 'Holds on lightly. You slide along it and it lets go sooner.' },
  E: { name: 'One-way wall →', group: 'Basics', tip: 'Lets you through going right only.' },
  W: { name: 'One-way wall ←', group: 'Basics', tip: 'Lets you through going left only.' },
  N: { name: 'One-way wall ↑', group: 'Basics', tip: 'Lets you through going up only.' },
  S: { name: 'One-way wall ↓', group: 'Basics', tip: 'Lets you through going down only.' },
  L: { name: 'One-way wall ↗', group: 'Basics', tip: 'Lets you through going up and right only.' },
  H: { name: 'One-way wall ↖', group: 'Basics', tip: 'Lets you through going up and left only.' },
  C: { name: 'One-way wall ↘', group: 'Basics', tip: 'Lets you through going down and right only.' },
  M: { name: 'One-way wall ↙', group: 'Basics', tip: 'Lets you through going down and left only.' },
  i: { name: 'Ice', group: 'Floors', tip: 'Slippery. Hard to turn, hard to stop.' },
  u: { name: 'Mud', group: 'Floors', tip: 'Sticky ground. Slows you right down.' },
  '?': { name: 'Water', group: 'Floors', tip: 'Slows you down as you wade through. On gravity maps you swim: up and down to swim, up at the surface to jump out.' },
  '§': { name: 'Sand', group: 'Floors', tip: 'Drags you a bit more than water and sprays as you plough through. On gravity maps you sink in a little.' },
  '°': { name: 'Ball pit', group: 'Floors', tip: 'Full of little balls to roll in and push around. On gravity maps they pile up and you burrow through.' },
  z: { name: 'Shock floor', group: 'Floors', tip: 'Paralyzes a ball that rolls onto it for a moment: no steering, it just glides. Can switch on and off on a timer, or pop.' },
  '6': { name: 'Conveyor →', group: 'Floors', tip: 'Pushes you right.' },
  '4': { name: 'Conveyor ←', group: 'Floors', tip: 'Pushes you left.' },
  '8': { name: 'Conveyor ↑', group: 'Floors', tip: 'Pushes you up.' },
  '2': { name: 'Conveyor ↓', group: 'Floors', tip: 'Pushes you down.' },
  f: { name: 'Conveyor ↗', group: 'Floors', tip: 'Pushes you up and right.' },
  y: { name: 'Conveyor ↖', group: 'Floors', tip: 'Pushes you up and left.' },
  l: { name: 'Conveyor ↘', group: 'Floors', tip: 'Pushes you down and right.' },
  a: { name: 'Conveyor ↙', group: 'Floors', tip: 'Pushes you down and left.' },
  '*': { name: 'Spike', group: 'Hazards', tip: 'Touch it and you pop.' },
  '@': { name: 'Bomb', group: 'Hazards', tip: 'Blasts every ball nearby away. Comes back after 30 s.' },
  G: { name: 'Black hole', group: 'Hazards', tip: 'Pulls balls in. Touching it pops you (Classic physics: it only pulls).' },
  w: { name: 'White hole', group: 'Movement', tip: 'Pushes balls away. Its core shoves you off.' },
  R: { name: 'Red flag', group: 'Flags', tip: 'Red\'s flag. Blue grabs it and takes it home to score.' },
  B: { name: 'Blue flag', group: 'Flags', tip: 'Blue\'s flag. Red grabs it and takes it home to score.' },
  Y: { name: 'Neutral flag', group: 'Flags', tip: 'The flag both teams race for in neutral flag.' },
  Q: { name: 'Rally ball', group: 'Flags', tip: 'The big ball in rally. Knock it into the other team\'s end zone. On other maps, a heavy ball anyone can push (4 at most).' },
  e: { name: 'Egg', group: 'Flags', tip: 'Where the egg starts in eggball.' },
  r: { name: 'Red spawn', group: 'Teams', tip: 'Red players start and come back here.' },
  b: { name: 'Blue spawn', group: 'Teams', tip: 'Blue players start and come back here.' },
  c: { name: 'Checkpoint', group: 'Teams', tip: 'Reach it and you respawn here.' },
  q: { name: 'Loop-de-loop', group: 'Gravity', tip: 'Gravity maps. A booster at the bottom sends you all the way round. This tile is its bottom middle; click it again for the big one.' },
  s: { name: 'Plain loop-de-loop', group: 'Gravity', tip: 'Gravity maps. No booster: come in fast (off a boost or a drop) to get round. Click it again for the big one.' },
  '5': { name: 'Spring', group: 'Gravity', tip: 'Launches you the way it faces, up unless you turn it. Any map. Click it again to turn it.' },
  '0': { name: 'Fan', group: 'Gravity', tip: 'Blows you along the six tiles it faces: you float on a gravity map, it\'s wind top-down. Click it again to turn it.' },
  ':': { name: 'Low gravity', group: 'Gravity', tip: 'Gravity maps. Paint an area: gravity is weaker in it, so you jump higher and fall slower.' },
  '|': { name: 'Gravity flip', group: 'Gravity', tip: 'Gravity maps. Paint an area: gravity points up in it. You fall to the ceiling; press down to jump off it.' },
  '/': { name: 'Grind rail', group: 'Gravity', tip: 'Gravity maps. Land on it to slide along without slowing. Jump or hold down to get off. Click it again to tilt it; set its length.' },
  ',': { name: 'Kicker', group: 'Gravity', tip: 'Gravity maps. A curved ramp: hit it fast and it launches you in an arc. Click it again to turn it.' },
  '+': { name: 'Magnet wall', group: 'Gravity', tip: 'Pulls you in from 2 tiles away. Hang from it and roll along it; press away to let go. Works on top-down maps too.' },
  V: { name: 'Cannon', group: 'Movement', tip: CANNON_SPIN_LIVE ? 'Roll in, turn with left and right, hold Space to charge, let go to fire. Click it again to turn its start aim.' : 'Roll in, aim with the arrows, hold Space to charge, let go to fire. Click it again to turn its start aim.' },
  '(': { name: 'Red speed tile', group: 'Teams', tip: 'Red players go faster on it.' },
  ')': { name: 'Blue speed tile', group: 'Teams', tip: 'Blue players go faster on it.' },
  [NEUTRAL_SPEED]: { name: 'Neutral speed tile', group: 'Teams', tip: 'Everyone goes faster on it, any team.' },
  '[': { name: 'Red end zone', group: 'Teams', tip: 'Red\'s end zone: where the flag, ball or egg is scored, by mode.' },
  ']': { name: 'Blue end zone', group: 'Teams', tip: 'Blue\'s end zone: where the flag, ball or egg is scored, by mode.' },
  o: { name: 'Boost', group: 'Movement', tip: 'Launches you the way you\'re rolling. Comes back after 10 s.' },
  m: { name: 'Red boost', group: 'Movement', tip: 'A boost only red players can use.' },
  n: { name: 'Blue boost', group: 'Movement', tip: 'A boost only blue players can use.' },
  p: { name: 'Portal', group: 'Movement', tip: TEAM_PORTALS_LIVE ? 'Sends you to its pair or its exit, at the same speed. A team portal takes only its team; others roll over it.' : 'Sends you to its pair or its exit, at the same speed.' },
  '-': { name: 'Swap pad', group: 'Movement', tip: 'Roll onto it while someone stands on its pair and you trade places. Pair two with Wire.' },
  P: { name: 'Portal exit', group: 'Movement', tip: 'Where a one-way portal drops you.' },
  '>': { name: 'Ramp, up to the right', group: 'Movement', tip: 'Roll off its high end fast and you fly over spikes and gates.' },
  '<': { name: 'Ramp, up to the left', group: 'Movement', tip: 'Roll off its high end fast and you fly over spikes and gates.' },
  '^': { name: 'Ramp, up', group: 'Movement', tip: 'Roll off its high end fast and you fly over spikes and gates.' },
  v: { name: 'Ramp, down', group: 'Movement', tip: 'Roll off its high end fast and you fly over spikes and gates.' },
  F: { name: 'Ramp, up and right', group: 'Movement', tip: 'Roll off its high corner fast and you fly over spikes and gates.' },
  A: { name: 'Ramp, up and left', group: 'Movement', tip: 'Roll off its high corner fast and you fly over spikes and gates.' },
  X: { name: 'Ramp, down and right', group: 'Movement', tip: 'Roll off its high corner fast and you fly over spikes and gates.' },
  Z: { name: 'Ramp, down and left', group: 'Movement', tip: 'Roll off its high corner fast and you fly over spikes and gates.' },
  '%': { name: 'Powerup', group: 'Movement', tip: 'Gives you a random powerup. Comes back after a minute.' },
  O: { name: 'Bumper', group: 'Movement', tip: 'Kicks you away hard.' },
  x: { name: 'Button', group: 'Switches', tip: 'Hold it to work the gates, bombs and walls linked to it.' },
  g: { name: 'Gate: off; pressing team\'s color when pressed', group: 'Switches', tip: 'Open until a button is held, then pops the other team.' },
  k: { name: 'Gate: pops all; pressing team\'s color when pressed', group: 'Switches', tip: 'Pops everyone until a button is held, then lets the pressing team through.' },
  h: { name: 'Red gate; pressing team\'s color when pressed', group: 'Switches', tip: 'Lets red through and pops blue, until a button is held.' },
  j: { name: 'Blue gate; pressing team\'s color when pressed', group: 'Switches', tip: 'Lets blue through and pops red, until a button is held.' },
  U: { name: 'Gate corner ◤', group: 'Switches', tip: 'A gate cut on the diagonal. Off; pressing team\'s color when pressed.' },
  I: { name: 'Gate corner ◥', group: 'Switches', tip: 'A gate cut on the diagonal. Off; pressing team\'s color when pressed.' },
  J: { name: 'Gate corner ◣', group: 'Switches', tip: 'A gate cut on the diagonal. Off; pressing team\'s color when pressed.' },
  K: { name: 'Gate corner ◢', group: 'Switches', tip: 'A gate cut on the diagonal. Off; pressing team\'s color when pressed.' },
  d: { name: 'Button wall, shut', group: 'Switches', tip: 'A wall until a linked button is held.' },
  D: { name: 'Button wall, open', group: 'Switches', tip: 'Open until a linked button is held, then a wall.' },
  t: { name: 'Timed door, open first', group: 'Switches', tip: 'Open 3 s, shut 3 s. Starts open.' },
  T: { name: 'Timed door, shut first', group: 'Switches', tip: 'Open 3 s, shut 3 s. Starts shut.' },
  /* the hazards pack (shared/traps.ts) */
  '¦': { name: 'Laser', group: 'Hazards', tip: SPIKE_SWITCH_LIVE ? 'Fires a beam until it meets a wall or another laser. Touch the beam and you pop; a team laser lets its own team through. Always on, timed, wired, on a switch or spinning. Click it again to turn it.' : 'Fires a beam until it meets a wall. Touch the beam and you pop. Always on, timed, wired to a button or spinning. Click it again to turn it.' },
  '¨': { name: 'Spike trap', group: 'Hazards', tip: 'Safe while its spikes are down. They peek, then shoot up and pop anyone on it. Timed, set off by stepping on it, or wired.' },
  '¤': { name: 'Saw blade', group: 'Hazards', tip: 'A spinning blade that circles this tile or rides a track. Touch it and you pop.' },
  '¬': { name: 'Crusher', group: 'Hazards', tip: 'A block that slams out and pulls back on a timer. It pushes you; caught against a wall, you pop. Click it again to turn it.' },
  '÷': { name: 'Crumbling floor', group: 'Hazards', tip: 'Cracks when a ball rolls onto it, breaks into a hole, then grows back. Top-down the hole pops you; on a gravity map you fall through.' },
  /* spike blocks and switches (shared/spikeBlocks.ts) */
  ...(SPIKE_SWITCH_LIVE ? {
    '£': { name: 'Spike block, yellow', group: 'Hazards', tip: 'A wall block with spikes on every side. Touch them and you pop. Always out, timed, or wired to a button.' },
    '¢': { name: 'Spike block, blue', group: 'Hazards', tip: 'A wall block whose spikes take turns with green ones. A switch swaps them; they flicker before they come out.' },
    '¥': { name: 'Spike block, green', group: 'Hazards', tip: 'A wall block whose spikes take turns with blue ones. A switch swaps them; they flicker before they come out.' },
    '¡': { name: 'Floor switch', group: 'Switches', tip: 'Roll onto it to swap the blue and green spike blocks, lasers and spike traps.' },
    '¿': { name: 'Press switch', group: 'Switches', tip: 'A block you hit to swap blue and green: jump into it (maps with Jumping on), or from below on gravity maps. Set to Hard hit, ram it from any side.' },
    '©': { name: 'Timer switch', group: 'Switches', tip: 'A block with a clock that swaps blue and green on its own. Set how long each stays out.' },
  } : {}),
  '}': { name: 'Stairs up →', group: 'Layers', tip: 'Roll across it going right to go up to the layer above. Back across it, down again.' },
  '{': { name: 'Stairs up ←', group: 'Layers', tip: 'Roll across it going left to go up to the layer above. Back across it, down again.' },
  '!': { name: 'Stairs up ↑', group: 'Layers', tip: 'Roll across it going up to go up to the layer above. Back across it, down again.' },
  ';': { name: 'Stairs up ↓', group: 'Layers', tip: 'Roll across it going down to go up to the layer above. Back across it, down again.' },
  '»': { name: 'Stairs down →', group: 'Layers', tip: 'Roll across it going right to go down to the layer below. Back across it, up again.' },
  '«': { name: 'Stairs down ←', group: 'Layers', tip: 'Roll across it going left to go down to the layer below. Back across it, up again.' },
  '¯': { name: 'Stairs down ↑', group: 'Layers', tip: 'Roll across it going up to go down to the layer below. Back across it, up again.' },
  '¸': { name: 'Stairs down ↓', group: 'Layers', tip: 'Roll across it going down to go down to the layer below. Back across it, up again.' },
};

/* Conveyors push toward their numpad side; one-way walls let you through going their compass way. */
/* unit vectors: the diagonal ones push as hard as the straight ones */
const R2 = Math.SQRT1_2;
export const CONVEYOR_DIR: Record<string, readonly [number, number]> = { '6': [1, 0], '4': [-1, 0], '8': [0, -1], '2': [0, 1], f: [R2, -R2], y: [-R2, -R2], l: [R2, R2], a: [-R2, R2] };
export const ONEWAY_DIR: Record<string, readonly [number, number]> = { E: [1, 0], W: [-1, 0], N: [0, -1], S: [0, 1], L: [R2, -R2], H: [-R2, -R2], C: [R2, R2], M: [-R2, R2] };
/* Timed doors run off the game clock (the server's tick), so the server, prediction and every screen agree.
   phase 0 (t) is open first, phase 1 (T) shut first. */
export function doorOpenAt(tick: number, phase: number, open = TIMING.doorOpen, shut = TIMING.doorShut) {
  const cycle = open + shut;
  const k = (((tick + (phase ? open : 0)) % cycle) + cycle) % cycle;
  return k < open;
}
/* ticks until a door next opens or shuts */
export function doorChangeIn(tick: number, phase: number, open = TIMING.doorOpen, shut = TIMING.doorShut) {
  const cycle = open + shut;
  const k = (((tick + (phase ? open : 0)) % cycle) + cycle) % cycle;
  return k < open ? open - k : cycle - k;
}

/* a low wall (hurdle): not solid for routes and reach (it can be jumped), a wall to grounded balls (physics.ts) */
export const LOW_WALL = '_';
export const isSolidChar = (c: string) => c === '#' || c === '=' || c === '~' || c === '&' || c === '$' || c === '+' || c === LASER_CHAR || c === undefined
  /* spike blocks, the press switch and the timer switch (shared/spikeBlocks.ts) */
  || c === '£' || c === '¢' || c === '¥' || c === '¿' || c === '©';
/* corner pieces: the wall corner each one has the shape of */
const DIAG_BASE: Record<string, string> = { '7': '7', '9': '9', '1': '1', '3': '3' };
export const diagBase = (c: string): string | undefined => DIAG_BASE[c];
export const isDiagChar = (c: string) => DIAG_BASE[c] !== undefined;
/* Wall materials. Square tiles of a material have their own char; any wall shape (# and the corners) can take one in
   MapDef.wallMat. Codes in ParsedMap.mat: 0 plain, then these in order. */
export const WALL_MATS = ['rubber', 'cushion', 'sticky', 'slick', 'metal', 'bouncy'] as const;
export type WallMat = (typeof WALL_MATS)[number];
export const MAT_CHAR: Partial<Record<WallMat, string>> = { rubber: '=', cushion: '~', sticky: '&', slick: '$' };
export const CHAR_MAT: Record<string, WallMat> = { '=': 'rubber', '~': 'cushion', '&': 'sticky', $: 'slick' };
/* (5: ice, drawn walls and contraptions only: no tile has it, so it isn't one of WALL_MATS; 6: metal, appended) */
export const MAT_CODE: Record<WallMat | 'ice', number> = { rubber: 1, cushion: 2, sticky: 3, slick: 4, ice: 5, metal: 6, bouncy: 7 };
/* metal's code (physics.ts pre-solve, render.ts, the client's clank) */
export const METAL_CODE = 6;
/* bouncy walls' code, and their push: the bounce (restitution) is 1 to 2, `def` when the map sets none; the speed a
   ball leaves one at is capped at exitMax tiles a second, the fastest the engine is checked to hold at a wall
   (scripts/wasm/parity-test.ts "wall hit at 50 tiles/s"; a super boost is about 30) */
export const BOUNCY_CODE = 7;
export const BOUNCY = { min: 1, max: 2, def: 1.5, exitMax: 50 } as const;
export const cleanBouncy = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(BOUNCY.min, Math.min(BOUNCY.max, v)) * 20) / 20 : undefined);
/* can take a material from wallMat: plain walls and corners */
export const takesMat = (c: string | undefined) => c === '#' || (c !== undefined && DIAG_BASE[c] !== undefined);
/* a tile's material, from its char or wallMat */
export function matOf(def: Pick<MapDef, 'wallMat'>, c: string | undefined, x: number, y: number): WallMat | undefined {
  if (c !== undefined && CHAR_MAT[c]) return CHAR_MAT[c];
  return takesMat(c) ? def.wallMat?.[`${x},${y}`] : undefined;
}
/* MapDef.wallMat as saved: known materials by valid keys */
export function cleanWallMat(v: unknown): MapDef['wallMat'] {
  if (!v || typeof v !== 'object') return undefined;
  const out: Record<string, WallMat> = {};
  for (const [k, m] of Object.entries(v as Record<string, unknown>)) if (/^\d+,\d+$/.test(k) && (WALL_MATS as readonly unknown[]).includes(m)) out[k] = m as WallMat;
  return Object.keys(out).length ? out : undefined;
}
export const isVoidChar = (c: string) => c === ' ';
/* the two neighbours each corner piece's open half faces */
const DIAG_OPEN: Record<string, [number, number][]> = { '7': [[1, 0], [0, 1]], '9': [[-1, 0], [0, 1]], '1': [[1, 0], [0, -1]], '3': [[-1, 0], [0, -1]] };
/* A corner piece whose open half faces empty space is the outside edge of a wall: its open half is drawn as empty
   space too, just its wall triangle (balls roll on that half, as on any empty space). */
export function diagOpensToVoid(m: { grid: string[][]; w: number; h: number }, x: number, y: number) {
  const open = DIAG_OPEN[DIAG_BASE[m.grid[y]?.[x]]];
  return !!open && open.some(([dx, dy]) => isVoidChar(charAt(m, x + dx, y + dy)));
}

const DIAG_OUT = new WeakMap<object, Uint8Array>();
export function diagHalfOutside(m: { grid: string[][]; w: number; h: number }, x: number, y: number) {
  let out = DIAG_OUT.get(m);
  if (!out) {
    const { w, h, grid } = m, reach = new Uint8Array(w * h), q: number[] = [];
    const opensTo = (cx: number, cy: number, dx: number, dy: number) => DIAG_OPEN[DIAG_BASE[grid[cy]?.[cx]]]?.some(([ox, oy]) => ox === dx && oy === dy);
    for (let cy = 0; cy < h; cy++) for (let cx = 0; cx < w; cx++) {
      const c = grid[cy][cx];
      if (isSolidChar(c) || isVoidChar(c) || isDiagChar(c)) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || reach[ny * w + nx] || !isDiagChar(grid[ny][nx]) || !opensTo(nx, ny, -dx, -dy)) continue;
        reach[ny * w + nx] = 1;
        q.push(ny * w + nx);
      }
    }
    while (q.length) {
      const k = q.pop()!, cx = k % w, cy = (k - cx) / w;
      for (const [dx, dy] of DIAG_OPEN[DIAG_BASE[grid[cy][cx]]] ?? []) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || reach[ny * w + nx] || !isDiagChar(grid[ny][nx]) || !opensTo(nx, ny, -dx, -dy)) continue;
        reach[ny * w + nx] = 1;
        q.push(ny * w + nx);
      }
    }
    out = new Uint8Array(w * h);
    for (let k = 0; k < w * h; k++) if (!reach[k] && isDiagChar(grid[(k / w) | 0][k % w])) out[k] = 1;
    DIAG_OUT.set(m, out);
  }
  return !!out[y * m.w + x] || diagOpensToVoid(m, x, y);
}

const DRAWN_MAP = new WeakMap<object, ParsedMap>();
/* per corner (TL, TR, BR, BL): its two sides, the corner piece that keeps the rest, the cut line's next cells */
const BEVEL_CORNERS: { sides: P[]; keep: string; along: P[] }[] = [
  { sides: [[0, -1], [-1, 0]], keep: '3', along: [[1, -1], [-1, 1]] },
  { sides: [[0, -1], [1, 0]], keep: '1', along: [[-1, -1], [1, 1]] },
  { sides: [[0, 1], [1, 0]], keep: '7', along: [[1, -1], [-1, 1]] },
  { sides: [[0, 1], [-1, 0]], keep: '9', along: [[-1, -1], [1, 1]] },
];
const slantOf = (c: string | undefined) => (c === '7' || c === '3' ? 1 : c === '9' || c === '1' ? 2 : 0);
export function drawnMap(m: ParsedMap): ParsedMap {
  const had = DRAWN_MAP.get(m);
  if (had) return had;
  let res = m;
  if (!m.cover) {
    const { w, h, grid } = m;
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? undefined : grid[y][x]);
    const outside = (x: number, y: number) => { const c = at(x, y); return c === undefined || isVoidChar(c); };
    /* candidates: cell -> the corner piece it would be drawn as */
    const cand = new Map<number, string>();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (grid[y][x] !== '#') continue;
      const hits = BEVEL_CORNERS.filter((k) => k.sides.every(([dx, dy]) => outside(x + dx, y + dy)));
      /* (exactly one corner open, and the two other sides not open: a lone post or a tip is left square) */
      if (hits.length !== 1) continue;
      const k = hits[0], others = SIDE.filter(([dx, dy]) => !k.sides.some(([sx, sy]) => sx === dx && sy === dy));
      if (others.some(([dx, dy]) => outside(x + dx, y + dy))) continue;
      cand.set(y * w + x, k.keep);
    }
    const ok = new Map<number, string>();
    for (const [i, keep] of cand) {
      const x = i % w, y = (i - x) / w;
      if (SIDE.some(([dx, dy]) => slantOf(at(x + dx, y + dy)) === slantOf(keep))) ok.set(i, keep);
    }
    /* then along each cut line, a cut that lines up with an accepted one */
    for (let grew = true; grew;) {
      grew = false;
      for (const [i, keep] of cand) {
        if (ok.has(i)) continue;
        const x = i % w, y = (i - x) / w, k = BEVEL_CORNERS.find((b) => b.keep === keep)!;
        if (k.along.some(([dx, dy]) => { const n = x + dx, q = y + dy; return n >= 0 && q >= 0 && n < w && q < h && ok.get(q * w + n) === keep; })) { ok.set(i, keep); grew = true; }
      }
    }
    if (ok.size) {
      const g2 = grid.map((row) => row.slice());
      for (const [i, keep] of ok) g2[(i / w) | 0][i % w] = keep;
      res = { ...m, grid: g2 } as ParsedMap;
      res.loops = traceWalls(res);
    }
  }
  DRAWN_MAP.set(m, res);
  return res;
}

/* ---------- Mirroring (authoring helper for symmetric maps) ---------- */

const TEAM_SWAP: Record<string, string> = { R: 'B', B: 'R', r: 'b', b: 'r', m: 'n', n: 'm', h: 'j', j: 'h', '(': ')', ')': '(', '[': ']', ']': '[' };
/* Every tile that points somewhere, as the four ways it can face, turning clockwise. Edge families face up, right,
   down, left; corner families fill the top-left, top-right, bottom-right, bottom-left corner. Turning, flipping and
   mirroring (here and in the editor, editor/ops.ts) all read this one table: a new directional piece adds a row. */
const DIR_FAMILIES: readonly { kind: 'edge' | 'corner'; chars: string; what: string }[] = [
  { kind: 'edge', chars: '^>v<', what: 'ramps' },
  { kind: 'edge', chars: '8624', what: 'conveyors' },
  { kind: 'edge', chars: 'NESW', what: 'one-way walls' },
  { kind: 'edge', chars: '!};{', what: 'stairs' },
  { kind: 'edge', chars: '¯»¸«', what: 'stairs down' },
  { kind: 'corner', chars: '7931', what: 'wall corners' },
  { kind: 'corner', chars: 'UIKJ', what: 'button wall corners' },
  { kind: 'corner', chars: 'yfla', what: 'diagonal conveyors' },
  { kind: 'corner', chars: 'AFXZ', what: 'diagonal ramps' },
  { kind: 'corner', chars: 'HLCM', what: 'corner pieces' },
];
type DirTurn = 'cw' | 'ccw' | 'fx' | 'fy' | 'r180';
/* each turn as a char-to-char table, built from DIR_FAMILIES */
export const DIR_TURNS: Record<DirTurn, Readonly<Record<string, string>>> = (() => {
  const t: Record<DirTurn, Record<string, string>> = { cw: {}, ccw: {}, fx: {}, fy: {}, r180: {} };
  const swap = (m: Record<string, string>, c: string, pairs: [number, number][]) => {
    for (const [a, b] of pairs) {
      m[c[a]] = c[b];
      m[c[b]] = c[a];
    }
  };
  for (const { kind, chars: c } of DIR_FAMILIES) {
    for (let i = 0; i < 4; i++) {
      t.cw[c[i]] = c[(i + 1) % 4];
      t.ccw[c[i]] = c[(i + 3) % 4];
      t.r180[c[i]] = c[(i + 2) % 4];
    }
    swap(t.fx, c, kind === 'edge' ? [[1, 3]] : [[0, 1], [2, 3]]);
    swap(t.fy, c, kind === 'edge' ? [[0, 2]] : [[0, 3], [1, 2]]);
  }
  return t;
})();
/* the tiles R turns in the editor */
export const turnsWithR = (c: string) => DIR_TURNS.cw[c] !== undefined;
const ROT180 = DIR_TURNS.r180, FLIPX = DIR_TURNS.fx;

/* Builds a full map from its left half. `rotate` = 180° point symmetry, otherwise a left-right mirror. */
export function mirrorHalf(half: string[], opts: { rotate: boolean; swapTeams?: boolean; overlap?: boolean }) {
  const h = half.length;
  const w = half[0].length;
  const out: string[] = [];
  for (let y = 0; y < h; y++) {
    let right = '';
    const srcRow = opts.rotate ? half[h - 1 - y] : half[y];
    for (let x = w - 1 - (opts.overlap ? 1 : 0); x >= 0; x--) {
      let c = srcRow[x];
      c = (opts.rotate ? ROT180[c] : FLIPX[c]) ?? c;
      if (opts.swapTeams !== false) c = TEAM_SWAP[c] ?? c;
      right += c;
    }
    out.push(half[y] + right);
  }
  const fullW = out[0].length;
  const map = (p: [number, number]): [number, number] => (opts.rotate ? [fullW - 1 - p[0], h - 1 - p[1]] : [fullW - 1 - p[0], p[1]]);
  return { tiles: out, map };
}

/* ---------- Parsed map ---------- */

export type FeatureType =
  | 'spike' | 'boost' | 'flag' | 'spawn' | 'bomb' | 'powerup' | 'button' | 'gate' | 'speed' | 'endzone' | 'portal' | 'rally' | 'egg'
  | 'bumper' | 'door' | 'checkpoint' | 'exit' | 'bwall' | 'whitehole' | 'swappad'
  /* the hazards pack's (shared/traps.ts): their state is the room's (wired, set off, a track's clock) */
  | 'laser' | 'trap' | 'crumble' | 'track'
  /* spike blocks' and switches' on/off state, and a wired yellow block's own (shared/spikeBlocks.ts) */
  | 'spikesw' | 'sblock';

type GateState = 'off' | 'all' | 'red' | 'blue';

export interface Feature {
  i: number;
  type: FeatureType;
  x: number; /* tile coords */
  y: number;
  cx: number; /* world center */
  cy: number;
  team: Team; /* 0 = neutral */
  /* gates */
  gateDefault?: GateState;
  gatePressed?: GateState | 'team';
  /* button → targets */
  targets?: number[];
  /* spawn areas: how far from the center a ball can appear */
  spread?: number;
  /* spawn tiles: how often this one is picked against the team's others (1 = as often) */
  weight?: number;
  /* buttons: ticks it stays pressed after the last ball leaves; -1: for good once pressed */
  hold?: number;
  /* portals: the tile it sends you to, the portal there (if any), and whether any portal leads here */
  to?: [number, number];
  pair?: number;
  exit?: boolean;
  /* paired both ways */
  twoWay?: boolean;
  /* portals: ticks it rests after a trip; boosts, bombs and powerups: ticks until it comes back (-1: once per game),
     when the map sets it */
  rest?: number;
  /* a powerup orb: the powerups it can give (MapDef.puPick), when the map sets them */
  pick?: PowerupKind[];
  /* a rotating powerup orb (MapDef.puRotate): ticks between turns */
  rot?: number;
  /* a black hole: a spike in every way (same touch, same pop), that also pulls, holeK strong. A white hole (its own
     type) has holePush: it pushes, and its core is solid */
  hole?: boolean;
  holeK?: number;
  holePush?: boolean;
  /* a black or white hole's own reach in tiles (MapDef.holes r), when the map sets it */
  holeR?: number;
  /* a bumper's own kick, as a multiple of the game's (MapDef.bumperKick), when the map sets it */
  kick?: number;
  /* timed doors: 0 open first, 1 shut first */
  phase?: number;
  /* button walls: a wall until pressed (true), or open until pressed (false) */
  shutFirst?: boolean;
  /* gate corners: the wall corner (7 9 1 3) whose triangle the gate fills */
  diag?: string;
  /* a portal with several one-way trips: each with its weight and the portal there (if any). `to` and `pair` are the
     likeliest (what bots plan with). */
  exits?: { to: [number, number]; w: number; pair?: number; toLayer?: number }[];
  /* how such a portal picks (MapDef.portalRoute; missing = by weight) */
  route?: PortalRoute;
  /* multi-layer maps (mapLayers.ts): the layer it's on (missing = the ground), and for a portal the layer `to` is on */
  layer?: number;
  toLayer?: number;
  /* a free object's feature (shared/objects.ts): its index in the map's objects. Its x, y are the cell its point is in
     and it's listed in byCell round it (OBJ_TOUCH), so code that scans cells may meet it more than once */
  obj?: number;
  /* a boost that launches one way only (a free boost with an arrow): the unit vector */
  dir?: [number, number];
  /* a free portal: the exact point it sends you to (its pair's) */
  toAt?: [number, number];
  /* a crumbling floor patch (shared/traps.ts): its tiles, y * w + x */
  cells?: number[];
}

export interface ParsedMap {
  def: MapDef;
  w: number;
  h: number;
  grid: string[][];
  features: Feature[];
  byCell: (number[] | undefined)[]; /* feature indices per cell */
  flags: Feature[];
  spawns: Record<number, Feature[]>;
  loops: { x: number; y: number }[][];
  gravity: number;
  /* each tile's wall material (0 plain, MAT_CODE otherwise) */
  mat: Uint8Array;
  /* maps with wall pieces or drawn walls (wallShapes.ts) only: the pieces as placed, the drawn walls that are valid,
     and which cells read as wall because of them (1: a piece's wall, 2: a drawn wall's; 0: the tile itself) */
  wallPieces?: PlacedPiece[];
  /* (each drawn wall resolved: CAD shapes become polygons with holes and lines, cad.ts FlatWall) */
  drawn?: FlatWall[];
  cover?: Uint8Array;
  /* multi-layer maps only: each layer's own view (index 0 is this map itself). A view has that layer's grid, byCell,
     walls and pieces, and shares the whole map's features, flags and spawns (mapLayers.ts layerView). */
  layers?: ParsedMap[];
  /* which of the layers are planes (bit n: layer n) */
  planes?: number;
  /* maps with free objects (the ground's view on a multi-layer map): the objects resolved and hashed by cell, and how
     many features they added (game loops that scan cells skip repeats of those) */
  objIx?: ObjIndex | null;
  objFeats?: number;
  /* maps with hazards (the ground's view on a multi-layer map): lasers, traps, saws, movers, tracks (shared/traps.ts) */
  trapIx?: TrapIx | null;
}

export function charAt(m: { grid: string[][]; w: number; h: number }, x: number, y: number) {
  if (x < 0 || y < 0 || x >= m.w || y >= m.h) return '#';
  return m.grid[y][x];
}

/* sub: one layer of a multi-layer map (parseLayered finishes the map as a whole) */
export function parseMap(def: MapDef, sub = false): ParsedMap {
  if (Array.isArray(def.layers) && def.layers.length) return parseLayered(def);
  const h = def.tiles.length;
  const w = Math.max(...def.tiles.map((r) => r.length));
  const grid = def.tiles.map((row) => {
    const cells = row.split('');
    while (cells.length < w) cells.push('#');
    return cells;
  });
  /* wall pieces and drawn walls: their cells read as wall to everything that goes by the grid */
  const shaped = shapeGrid(def, grid, w, h);
  const features: Feature[] = [];
  const byCell: (number[] | undefined)[] = new Array(w * h);
  /* a boost's, bomb's or powerup's own timer (MapDef.tileRest): ticks, or -1 for once per game */
  const tileRestAt = (x: number, y: number): Partial<Feature> => {
    const r = def.tileRest?.[`${x},${y}`];
    if (typeof r !== 'number' || !Number.isFinite(r)) return {};
    return { rest: r < 0 ? -1 : Math.round(Math.min(r, 600) * TICK_RATE) };
  };
  /* a powerup orb's own picks (MapDef.puPick, else puPickAll) */
  const pickAt = (x: number, y: number): Partial<Feature> => {
    const own = def.puPick?.[`${x},${y}`];
    const list = (own?.length ? own : def.puPickAll ?? []).filter((k): k is PowerupKind => (POWERUPS as readonly string[]).includes(k));
    const r = def.puRotate?.[`${x},${y}`];
    const rot = typeof r === 'number' && Number.isFinite(r) && r >= 5 ? { rot: Math.round(Math.min(30, r) * TICK_RATE) } : {};
    return list.length ? { pick: [...new Set(list)], ...rot } : rot;
  };
  /* a spawn tile's own radius and weight (MapDef.spawnOpts, else spawnAll) */
  const spawnAt = (x: number, y: number): Partial<Feature> => {
    const o = { ...(def.spawnAll ?? {}), ...(def.spawnOpts?.[`${x},${y}`] ?? {}) };
    const out: Partial<Feature> = {};
    if (typeof o.r === 'number' && Number.isFinite(o.r)) out.spread = Math.max(0, Math.min(30, o.r));
    if (typeof o.w === 'number' && Number.isFinite(o.w)) out.weight = Math.max(0, Math.min(100, o.w));
    return out;
  };
  /* a button's own hold (MapDef.buttonHold, else buttonHoldAll) */
  const holdAt = (x: number, y: number): Partial<Feature> => {
    const s = def.buttonHold?.[`${x},${y}`] ?? def.buttonHoldAll;
    if (typeof s !== 'number' || !Number.isFinite(s) || s === 0) return {};
    return { hold: s < 0 ? -1 : Math.round(Math.min(s, 600) * TICK_RATE) };
  };
  /* a hole's own reach (MapDef.holes r), snapped to a preset */
  const holeRAt = (o: { r?: unknown } | undefined): Partial<Feature> =>
    typeof o?.r === 'number' && Number.isFinite(o.r) ? { holeR: snapPreset(HOLE_RADII, o.r) } : {};
  const add = (type: FeatureType, x: number, y: number, team: Team, extra: Partial<Feature> = {}) => {
    /* a team tile made green's or gold's (MapDef.tileTeam 3 or 4: spawns, team boosts, speed tiles, end zones) */
    if (team && type !== 'flag' && type !== 'gate') {
      const tt = tileTeamAt(def, x, y);
      if (tt) team = tt as Team;
    }
    const f: Feature = { i: features.length, type, x, y, cx: x + 0.5, cy: y + 0.5, team, ...extra };
    features.push(f);
    (byCell[y * w + x] ??= []).push(f.i);
    return f;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = grid[y][x];
      switch (c) {
        case '*': add('spike', x, y, 0); break;
        case 'G': {
          const o = def.holes?.[`${x},${y}`];
          const k = typeof o?.k === 'number' && Number.isFinite(o.k) ? Math.max(0.25, Math.min(3, o.k)) : 1;
          add('spike', x, y, 0, { hole: true, holeK: k, ...holeRAt(o) });
          break;
        }
        case 'w': {
          const o = def.holes?.[`${x},${y}`];
          const k = typeof o?.k === 'number' && Number.isFinite(o.k) ? Math.max(0.25, Math.min(3, o.k)) : 1;
          add('whitehole', x, y, 0, { holeK: k, holePush: true, ...holeRAt(o) });
          break;
        }
        case 'O': {
          const kk = presetAt(def.bumperKick, x, y, BUMPER_KICKS);
          add('bumper', x, y, 0, kk === undefined ? {} : { kick: kk });
          break;
        }
        case 'c': add('checkpoint', x, y, 0); break;
        case 'P': add('exit', x, y, 0); break;
        case 'd': add('bwall', x, y, 0, { shutFirst: true }); break;
        case 'D': add('bwall', x, y, 0, { shutFirst: false }); break;
        case 't': add('door', x, y, 0, { phase: 0 }); break;
        case 'T': add('door', x, y, 0, { phase: 1 }); break;
        case 'o': add('boost', x, y, 0, tileRestAt(x, y)); break;
        case 'm': add('boost', x, y, TEAM_RED, tileRestAt(x, y)); break;
        case 'n': add('boost', x, y, TEAM_BLUE, tileRestAt(x, y)); break;
        case 'R': add('flag', x, y, TEAM_RED); break;
        case 'B': add('flag', x, y, TEAM_BLUE); break;
        case 'Y': add('flag', x, y, 0); break;
        case 'r': add('spawn', x, y, TEAM_RED, spawnAt(x, y)); break;
        case 'b': add('spawn', x, y, TEAM_BLUE, spawnAt(x, y)); break;
        case '@': add('bomb', x, y, 0, tileRestAt(x, y)); break;
        case '%': add('powerup', x, y, 0, { ...tileRestAt(x, y), ...pickAt(x, y) }); break;
        case 'x': add('button', x, y, 0, { targets: [], ...holdAt(x, y) }); break;
        case 'g': add('gate', x, y, 0, { gateDefault: 'off', gatePressed: 'team' }); break;
        case 'k': add('gate', x, y, 0, { gateDefault: 'all', gatePressed: 'team' }); break;
        case 'h': add('gate', x, y, TEAM_RED, { gateDefault: 'red', gatePressed: 'team' }); break;
        case 'j': add('gate', x, y, TEAM_BLUE, { gateDefault: 'blue', gatePressed: 'team' }); break;
        case 'U': add('gate', x, y, 0, { gateDefault: 'off', gatePressed: 'team', diag: '7' }); break;
        case 'I': add('gate', x, y, 0, { gateDefault: 'off', gatePressed: 'team', diag: '9' }); break;
        case 'J': add('gate', x, y, 0, { gateDefault: 'off', gatePressed: 'team', diag: '1' }); break;
        case 'K': add('gate', x, y, 0, { gateDefault: 'off', gatePressed: 'team', diag: '3' }); break;
        case '(': add('speed', x, y, TEAM_RED); break;
        case ')': add('speed', x, y, TEAM_BLUE); break;
        /* (team 0: every team's, physics.ts onTeamTile) */
        case NEUTRAL_SPEED: add('speed', x, y, 0); break;
        case '[': add('endzone', x, y, TEAM_RED); break;
        case ']': add('endzone', x, y, TEAM_BLUE); break;
        case 'p': {
          const rest = def.portalRest?.[`${x},${y}`] ?? def.portalRestAll;
          /* (a team portal: MapDef.tileTeam on its cell takes only that team's balls, shared/teamPortalsLive.ts) */
          add('portal', x, y, TEAM_PORTALS.on ? (tileTeamAt(def, x, y) as Team) : 0, typeof rest === 'number' && rest >= 0 ? { rest: Math.round(Math.min(rest, 600) * TICK_RATE) } : {});
          break;
        }
        case 'Q': add('rally', x, y, 0); break;
        case 'e': add('egg', x, y, 0); break;
        case '-': add('swappad', x, y, 0); break;
        case LASER_CHAR: add('laser', x, y, 0); break;
        case TRAP_CHAR: add('trap', x, y, 0); break;
      }
    }
  }
  /* crumbling floor patches (shared/traps.ts): a feature each */
  if (def.tiles.some((r) => r.includes(CRUMBLE_CHAR))) crumbleFeatures(def, grid, w, h, (type, x, y, extra) => add(type, x, y, 0, extra));
  const at = (p: MapCell, type: FeatureType) =>
    (byCell[p[1] * w + p[0]] ?? []).map((i) => features[i]).find((f) => f.type === type);
  resolveLinks(def, features, at, w, h);
  const spawns: Record<number, Feature[]> = { 1: [], 2: [] };
  for (const z of def.spawnZones ?? []) {
    if ((z.team === TEAM_RED || z.team === TEAM_BLUE) && z.x >= 0 && z.y >= 0 && z.x < w && z.y < h) add('spawn', z.x | 0, z.y | 0, z.team, { spread: Math.max(0, Math.min(20, +z.r || 0)) });
  }
  /* free objects' features, after every tile's (shared/objects.ts) */
  const objIx = def.objects?.length ? addObjects(def, [{ byCell }], features, w, h) : null;
  /* (green's and gold's only on maps that have them: 4-team maps, MapDef.tileTeam) */
  for (const f of features) if (f.type === 'spawn') (spawns[f.team] ??= []).push(f);
  const m: ParsedMap = {
    def, w, h, grid, features, byCell,
    flags: features.filter((f) => f.type === 'flag'),
    spawns,
    loops: [],
    gravity: def.gravity ?? 0,
    mat: new Uint8Array(w * h),
  };
  if (objIx) {
    m.objIx = objIx;
    m.objFeats = features.length - objIx.feat0;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const mt = matOf(def, grid[y][x], x, y);
    if (mt) m.mat[y * w + x] = MAT_CODE[mt];
  }
  if (shaped) {
    Object.assign(m, shaped);
    /* a piece's or drawn wall's material is its own (on the cells it covers) */
    for (const p of shaped.wallPieces) for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) {
      /* (a piece without one keeps what wallMat gives each of its cells) */
      if (p.cover[j * p.w + i] && p.mat) m.mat[(p.y + j) * w + p.x + i] = MAT_CODE[p.mat as WallMat];
    }
    for (const d of shaped.drawn) if (d.mat) for (const k of drawnCells(d, w, h)) if (shaped.cover[k] === 2) m.mat[k] = MAT_CODE[d.mat];
  }
  m.loops = shaped ? traceShaped(m) : traceWalls(m);
  /* the hazards (shared/traps.ts), last: their objects' and tracks' features come after every other */
  if (!sub) {
    const tx = buildTraps(def, [m], features, objIx?.list.map((r) => r.o) ?? [], w, h, (type, x, y, _l, extra) => add(type, x, y, 0, extra));
    if (tx) m.trapIx = tx;
  }
  return m;
}

/* most layers a map can have, the ground included */
export const MAX_LAYERS = 4;
/* stairs, by the way they rise: → ← ↑ ↓ (mapLayers.ts STAIR_DIR) */
export const STAIR_CHARS = '}{!;';
/* stairs down, by the way they go down: → ← ↑ ↓ (mapLayers.ts STAIR_DOWN_DIR). Placed on an upper layer; a down stair
   on layer n is the same as an up stair on layer n - 1 facing the other way */
export const STAIR_DOWN_CHARS = '»«¯¸';
/* a layer's name as players see it: its own, else "Ground", "Floor 2", "Plane B" ... */
export function layerLabel(def: Pick<MapDef, 'layers'>, l: number): string {
  if (!l) return 'Ground';
  const L = def.layers?.[l - 1];
  if (L?.name?.trim()) return L.name.trim();
  if (L?.kind === 'plane') {
    const k = (def.layers ?? []).slice(0, l).filter((x) => x?.kind === 'plane').length;
    return `Plane ${String.fromCharCode(65 + k)}`;
  }
  return `Floor ${1 + 1 + (def.layers ?? []).slice(0, l - 1).filter((x) => x?.kind !== 'plane').length}`;
}
/* A layer's rows at the ground's size: missing cells and rows are wall, extra ones dropped. */
export function fitLayerRows(tiles: unknown, w: number, h: number): string[] {
  const rows = Array.isArray(tiles) ? tiles : [];
  const out: string[] = [];
  for (let y = 0; y < h; y++) {
    const r = typeof rows[y] === 'string' ? (rows[y] as string).slice(0, w) : '';
    out.push(r.length < w ? r + '#'.repeat(w - r.length) : r);
  }
  return out;
}
/* The map as one layer sees it, for parsing: that layer's tiles and per-tile settings, the map's own rules, and no
   links or portals (those are joined across all layers afterwards). */
export function layerDef(def: MapDef, l: number): MapDef {
  const base: MapDef = { ...def, layers: undefined, links: undefined, portals: undefined, oneWay: undefined, oneWayWeight: undefined, objects: undefined };
  if (!l) {
    if (def.drawn?.some((n) => n?.mov)) base.drawn = fixedDrawnOf(def, 0) as DrawnWall[];
    return base;
  }
  const L = def.layers?.[l - 1];
  const h = def.tiles.length, w = Math.max(0, ...def.tiles.map((r) => r.length));
  const sub: MapDef = { ...base, spawnZones: undefined, tiles: fitLayerRows(L?.tiles, w, h) };
  const rec = sub as unknown as Record<string, unknown>;
  for (const k of LAYER_FIELDS) rec[k] = (L as Record<string, unknown> | undefined)?.[k];
  /* (a layer's movable shapes aren't its walls: shared/movable.ts, picked against the whole map's cap) */
  if (sub.drawn?.some((n) => n?.mov)) sub.drawn = fixedDrawnOf(def, l) as DrawnWall[];
  return sub;
}
/* A multi-layer map: each layer parsed on its own, its features added to one list (tagged with their layer), then
   buttons and portals joined across layers. The ground's view is the map itself. */
function parseLayered(def: MapDef): ParsedMap {
  const n = Math.min(def.layers!.length, MAX_LAYERS - 1);
  const ground = parseMap(layerDef(def, 0), true);
  ground.def = def;
  const { w, h, features } = ground;
  const views: ParsedMap[] = [ground];
  let planes = 0;
  for (let l = 1; l <= n; l++) {
    const v = parseMap(layerDef(def, l), true);
    const off = features.length;
    for (const f of v.features) {
      f.i += off;
      f.layer = l;
      features.push(f);
    }
    v.byCell = v.byCell.map((c) => c?.map((i) => i + off));
    v.features = features;
    views.push(v);
    if (def.layers![l - 1]?.kind === 'plane') planes |= 1 << l;
  }
  const at = (p: MapCell, type: FeatureType) => {
    const v = views[p[2] ?? 0];
    if (!v || p[0] < 0 || p[1] < 0 || p[0] >= w || p[1] >= h) return undefined;
    return (v.byCell[p[1] * w + p[0]] ?? []).map((i) => features[i]).find((f) => f.type === type);
  };
  resolveLinks(def, features, at, w, h);
  /* free objects, each on its own layer, after every layer's tiles (shared/objects.ts) */
  if (def.objects?.length) {
    const ix = addObjects(def, views, features, w, h);
    if (ix) {
      ground.objIx = ix;
      ground.objFeats = features.length - ix.feat0;
    }
  }
  /* the hazards (shared/traps.ts), every layer's, last */
  const tx = buildTraps(def, views, features, ground.objIx?.list.map((r) => r.o) ?? [], w, h, (type, x, y, l, extra) => {
    const v = views[l] ?? ground;
    const f: Feature = { i: features.length, type, x, y, cx: x + 0.5, cy: y + 0.5, team: 0, ...(l ? { layer: l } : {}), ...extra };
    features.push(f);
    (v.byCell[y * w + x] ??= []).push(f.i);
    return f;
  });
  if (tx) ground.trapIx = tx;
  const spawns: Record<number, Feature[]> = { 1: [], 2: [] };
  /* (green's and gold's only on maps that have them: 4-team maps, MapDef.tileTeam) */
  for (const f of features) if (f.type === 'spawn') (spawns[f.team] ??= []).push(f);
  const flags = features.filter((f) => f.type === 'flag');
  for (const v of views) {
    v.spawns = spawns;
    v.flags = flags;
    v.planes = planes;
    v.layers = views;
  }
  return ground;
}

/* The free objects' features (spikes, holes, bumpers, boosts, powerups, portals) at their exact points, each listed in
   byCell in every cell within OBJ_TOUCH of it, and their portals paired. views: each layer's byCell. */
function addObjects(def: MapDef, views: { byCell: (number[] | undefined)[] }[], features: Feature[], w: number, h: number): (ObjIndex & { feat0: number }) | null {
  const ix = buildObjIndex(def) as (ObjIndex & { feat0: number }) | null;
  if (!ix) return null;
  ix.feat0 = features.length;
  const of = new Map<number, Feature>();
  for (const s of objFeatures(ix)) {
    const r = s.r, v = views[r.l];
    if (!v) continue;
    const f: Feature = { i: features.length, type: s.type, x: Math.min(w - 1, Math.floor(r.x)), y: Math.min(h - 1, Math.floor(r.y)), cx: r.x, cy: r.y, team: s.team as Team, obj: r.i, ...s.extra };
    if (r.l) f.layer = r.l;
    features.push(f);
    of.set(r.i, f);
    for (let cy = Math.max(0, Math.floor(r.y - OBJ_TOUCH)); cy <= Math.min(h - 1, Math.floor(r.y + OBJ_TOUCH)); cy++)
      for (let cx = Math.max(0, Math.floor(r.x - OBJ_TOUCH)); cx <= Math.min(w - 1, Math.floor(r.x + OBJ_TOUCH)); cx++) (v.byCell[cy * w + cx] ??= []).push(f.i);
  }
  for (const [a, b] of objPortalPairs(ix)) {
    const fa = of.get(a), fb = of.get(b);
    if (!fa || !fb) continue;
    for (const [p, q] of [[fa, fb], [fb, fa]]) {
      p.to = [q.x, q.y];
      p.toAt = [q.cx, q.cy];
      if (q.layer) p.toLayer = q.layer;
      p.pair = q.i;
      p.twoWay = true;
      q.exit = true;
    }
  }
  return ix;
}

/* Buttons to what they work, and portals to where they lead (both ways, one-way, or one of several by weight). `at`
   finds the feature of a type on a cell (multi-layer maps: on the cell's layer). */
function resolveLinks(def: MapDef, features: Feature[], at: (p: MapCell, type: FeatureType) => Feature | undefined, w: number, h: number) {
  for (const l of def.links ?? []) {
    const b = at(l.button, 'button');
    if (!b) continue;
    for (const t of l.targets) {
      const g = at(t, 'gate') ?? at(t, 'bomb') ?? at(t, 'bwall') ?? at(t, 'laser') ?? at(t, 'trap');
      if (g && !b.targets!.includes(g.i)) b.targets!.push(g.i);
    }
  }
  const send = (from: Feature, to: MapCell) => {
    from.to = [to[0], to[1]];
    if (to[2]) from.toLayer = to[2];
    else delete from.toLayer;
    const dest = at(to, 'portal');
    from.pair = dest?.i;
    if (dest) dest.exit = true;
  };
  for (const [a, b] of def.portals ?? []) {
    const pa = at(a, 'portal');
    const pb = at(b, 'portal');
    if (pa && pb && pa !== pb) {
      send(pa, b);
      send(pb, a);
      pa.twoWay = pb.twoWay = true;
    }
    /* swap pads pair the same way: each knows the other (shared/teamMech.ts) */
    const sa = at(a, 'swappad'), sb = at(b, 'swappad');
    if (sa && sb && sa !== sb) {
      sa.pair = sb.i;
      sb.pair = sa.i;
    }
  }
  /* one-way trips, grouped by portal: one is a plain trip; several are picked from by weight */
  const trips = new Map<Feature, { to: MapCell; w: number }[]>();
  for (const [a, b] of def.oneWay ?? []) {
    const pa = at(a, 'portal');
    const inside = b[0] >= 0 && b[1] >= 0 && b[0] < w && b[1] < h;
    if (!pa || !inside || (a[0] === b[0] && a[1] === b[1] && (a[2] ?? 0) === (b[2] ?? 0))) continue;
    const list = trips.get(pa) ?? [];
    if (list.some((t) => t.to[0] === b[0] && t.to[1] === b[1] && (t.to[2] ?? 0) === (b[2] ?? 0))) continue;
    const wt = def.oneWayWeight?.[oneWayKey(a, b)];
    list.push({ to: mapCell(b[0], b[1], b[2]), w: typeof wt === 'number' && wt > 0 && Number.isFinite(wt) ? wt : 1 });
    trips.set(pa, list);
  }
  for (const [pa, list] of trips) {
    if (list.length === 1) { send(pa, list[0].to); continue; }
    /* (a routed portal, 2 to 8 exits on the ground: portalroute.rs) */
    const route = !pa.layer && list.length <= PORTAL_ROUTE_MAX ? def.portalRoute?.[`${pa.x},${pa.y}`] : undefined;
    if (route && (PORTAL_ROUTES as readonly unknown[]).includes(route)) pa.route = route;
    pa.exits = list.map((t) => {
      const dest = at(t.to, 'portal');
      if (dest) dest.exit = true;
      return { to: [t.to[0], t.to[1]] as [number, number], w: t.w, pair: dest?.i, ...(t.to[2] ? { toLayer: t.to[2] } : {}) };
    });
    /* the likeliest (first of equals) stands for the portal where only one answer fits */
    send(pa, list.reduce((b, t) => (t.w > b.w ? t : b)).to);
  }
  /* a one-way trip can overwrite one end of a pair; it is two-way only while each still leads to the other */
  for (const f of features) if (f.twoWay && (f.pair === undefined || features[f.pair].pair !== f.i)) f.twoWay = false;
}

/* ---------- Wall tracing ----------
 Every solid tile contributes its outline as directed edges, all wound the same way. Edges shared by two solid
 tiles appear once in each direction and cancel. What is left is the exact boundary between wall and floor,
 which is joined into closed loops and turned into Box2D chain shapes. Chains carry ghost vertices, so balls
 slide along long walls without catching on tile seams. */

type P = [number, number];
/* the neighbour across each side of a square's outline: top, right, bottom, left */
const SIDE: P[] = [[0, -1], [1, 0], [0, 1], [-1, 0]];

export function tileOutline(c: string, x: number, y: number): P[] | null {
  const TL: P = [x, y], TR: P = [x + 1, y], BR: P = [x + 1, y + 1], BL: P = [x, y + 1];
  if (isSolidChar(c)) return [TL, TR, BR, BL];
  switch (DIAG_BASE[c]) {
    case '7': return [TL, TR, BL];
    case '9': return [TL, TR, BR];
    case '3': return [TR, BR, BL];
    case '1': return [TL, BR, BL];
  }
  return null;
}

function traceWalls(m: ParsedMap) {
  /* numeric keys: points run from -1 to w+1 and h+1 */
  const H = m.h + 3, NP = (m.w + 3) * H;
  const key = (p: P) => (p[0] + 1) * H + (p[1] + 1);
  const edges = new Map<number, { a: P; b: P }>();
  const ek = (a: P, b: P) => key(a) * NP + key(b);
  const eff = (x: number, y: number) => charAt(m, x, y);
  const square = (x: number, y: number) => isSolidChar(eff(x, y));
  for (let y = -1; y <= m.h; y++) {
    for (let x = -1; x <= m.w; x++) {
      const c = eff(x, y);
      const poly = tileOutline(c, x, y);
      if (!poly) continue;
      /* a side two wall squares share always cancels, so skip it (big maps are mostly wall) */
      const solid = isSolidChar(c);
      for (let i = 0; i < poly.length; i++) {
        if (solid && square(x + SIDE[i][0], y + SIDE[i][1])) continue;
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        const rev = ek(b, a);
        if (edges.has(rev)) edges.delete(rev);
        else edges.set(ek(a, b), { a, b });
      }
    }
  }
  /* Drop the outside of the padding ring. */
  const onFrame = (p: P) => p[0] === -1 || p[1] === -1 || p[0] === m.w + 1 || p[1] === m.h + 1;
  for (const [k, e] of edges) if (onFrame(e.a) && onFrame(e.b)) edges.delete(k);

  const from = new Map<number, { a: P; b: P }[]>();
  for (const e of edges.values()) {
    const k = key(e.a);
    const list = from.get(k);
    if (list) list.push(e);
    else from.set(k, [e]);
  }
  const used = new Set<{ a: P; b: P }>();
  const loops: { x: number; y: number }[][] = [];
  for (const start of edges.values()) {
    if (used.has(start)) continue;
    const pts: P[] = [];
    let e: { a: P; b: P } | undefined = start;
    let prevDir: P | null = null;
    while (e && !used.has(e)) {
      used.add(e);
      pts.push(e.a);
      const d: P = [e.b[0] - e.a[0], e.b[1] - e.a[1]];
      prevDir = d;
      const options: { a: P; b: P }[] = (from.get(key(e.b)) ?? []).filter((o) => !used.has(o));
      if (options.length > 1 && prevDir) {
        /* At a pinch point, take the sharpest turn toward the solid side so loops don't cross. */
        const pd: P = prevDir;
        options.sort((p, q) => turn(pd, p) - turn(pd, q));
      }
      e = options[0];
    }
    const simple = simplify(pts);
    if (simple.length >= 3) loops.push(simple.map(([x, y]) => ({ x, y })));
  }
  return loops;
}

function turn(d: P, e: { a: P; b: P }) {
  const n: P = [e.b[0] - e.a[0], e.b[1] - e.a[1]];
  /* Positive cross = turning clockwise on screen (y down), which is toward the solid for our winding. */
  return -(d[0] * n[1] - d[1] * n[0]);
}

/* Drops points in the middle of straight runs. One linear pass at a time, until nothing changes. */
function simplify(pts: P[]) {
  let out = pts;
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    const res: P[] = [];
    const n = out.length;
    for (let i = 0; i < n; i++) {
      const a = res.length ? res[res.length - 1] : out[n - 1];
      const b = out[i];
      const c = out[(i + 1) % n];
      const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      const dot = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]);
      if (cross === 0 && dot > 0 && res.length + (n - i) > 3) {
        changed = true;
        continue;
      }
      res.push(b);
    }
    out = res;
  }
  return out;
}

/* ---------- Wall pieces and drawn walls in the grid ----------
 A piece's cells with any wall become '#' and its open cells floor; a drawn wall's cells become '#' unless they are
 wall already. `cover` says which cells are wall only because of them, so the outline below and the art leave those
 to the pieces' own shapes. */
function shapeGrid(def: MapDef, grid: string[][], w: number, h: number) {
  const pieces = placePieces(def.shapes, w, h);
  /* (movable shapes aren't walls: shared/movable.ts, built as props by contraptions.ts) */
  const drawn = resolveDrawn(fixedDrawn(def) as DrawnWall[] | undefined, w, h);
  if (!pieces.length && !drawn.length) return null;
  const cover = new Uint8Array(w * h);
  for (const p of pieces) for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) {
    const x = p.x + i, y = p.y + j;
    if (p.cover[j * p.w + i]) {
      grid[y][x] = '#';
      cover[y * w + x] = 1;
    } else if (isSolidChar(grid[y][x]) || isDiagChar(grid[y][x])) grid[y][x] = '.';
  }
  /* (a ghost is looks only, and a one-way line lets balls through, so neither is wall on the grid) */
  for (const d of drawn) if (!d.ghost && !d.ow) for (const k of drawnCells(d, w, h)) {
    const x = k % w, y = (k / w) | 0;
    if (cover[k] || isSolidChar(grid[y][x]) || isDiagChar(grid[y][x])) continue;
    grid[y][x] = '#';
    cover[k] = 2;
  }
  return { wallPieces: pieces, drawn, cover };
}

/* The wall outline of a map with pieces: as traceWalls, with each piece's polygons in place of its cells' squares.
 Straight edges along whole tile lines are cut at every whole point and at every piece corner on that line, so a
 piece's side cancels against the walls beside it exactly and the chain runs on round the curve without a seam.
 (Drawn walls are their own bodies; their cells count as floor here.) */
function traceShaped(m: ParsedMap) {
  const cover = m.cover!;
  const real = (x: number, y: number) => (x < 0 || y < 0 || x >= m.w || y >= m.h ? '#' : cover[y * m.w + x] ? '.' : m.grid[y][x]);
  const raw: { a: P; b: P }[] = [];
  /* piece corners on whole lines: "x:3" lists the y of each one on the line x = 3 ("y:5" the x on y = 5) */
  const cuts = new Map<string, number[]>();
  const cutAt = (k: string, v: number) => {
    const l = cuts.get(k);
    if (l) l.push(v);
    else cuts.set(k, [v]);
  };
  for (let y = -1; y <= m.h; y++) for (let x = -1; x <= m.w; x++) {
    const c = real(x, y);
    const poly = tileOutline(c, x, y);
    if (!poly) continue;
    const solid = isSolidChar(c);
    for (let i = 0; i < poly.length; i++) {
      if (solid && isSolidChar(real(x + SIDE[i][0], y + SIDE[i][1]))) continue;
      raw.push({ a: poly[i], b: poly[(i + 1) % poly.length] });
    }
  }
  for (const pc of m.wallPieces ?? []) for (const poly of pc.polys) for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as P, b = poly[(i + 1) % poly.length] as P;
    raw.push({ a, b });
    if (a[0] === b[0] && Number.isInteger(a[0])) { cutAt(`x:${a[0]}`, a[1]); cutAt(`x:${a[0]}`, b[1]); }
    if (a[1] === b[1] && Number.isInteger(a[1])) { cutAt(`y:${a[1]}`, a[0]); cutAt(`y:${a[1]}`, b[0]); }
  }
  const pk = (p: P) => `${p[0]},${p[1]}`;
  const edges = new Map<string, { a: P; b: P }>();
  const add = (a: P, b: P) => {
    const rev = `${pk(b)}>${pk(a)}`;
    if (edges.has(rev)) edges.delete(rev);
    else edges.set(`${pk(a)}>${pk(b)}`, { a, b });
  };
  for (const { a, b } of raw) {
    const vert = a[0] === b[0] && Number.isInteger(a[0]), horiz = a[1] === b[1] && Number.isInteger(a[1]);
    if (!vert && !horiz) { add(a, b); continue; }
    const i = vert ? 1 : 0, v0 = a[i], v1 = b[i], lo = Math.min(v0, v1), hi = Math.max(v0, v1);
    const at = new Set<number>();
    for (let v = Math.floor(lo) + 1; v < hi; v++) at.add(v);
    for (const v of cuts.get(vert ? `x:${a[0]}` : `y:${a[1]}`) ?? []) if (v > lo && v < hi) at.add(v);
    if (!at.size) { add(a, b); continue; }
    const list = [...at].sort((p, q) => (v1 > v0 ? p - q : q - p));
    let prev = a;
    for (const v of list) {
      const p: P = vert ? [a[0], v] : [v, a[1]];
      add(prev, p);
      prev = p;
    }
    add(prev, b);
  }
  const onFrame = (p: P) => p[0] === -1 || p[1] === -1 || p[0] === m.w + 1 || p[1] === m.h + 1;
  for (const [k, e] of edges) if (onFrame(e.a) && onFrame(e.b)) edges.delete(k);
  const from = new Map<string, { a: P; b: P }[]>();
  for (const e of edges.values()) {
    const list = from.get(pk(e.a));
    if (list) list.push(e);
    else from.set(pk(e.a), [e]);
  }
  const used = new Set<{ a: P; b: P }>();
  const loops: { x: number; y: number }[][] = [];
  for (const start of edges.values()) {
    if (used.has(start)) continue;
    const pts: P[] = [];
    let e: { a: P; b: P } | undefined = start;
    while (e && !used.has(e)) {
      used.add(e);
      pts.push(e.a);
      const pd: P = [e.b[0] - e.a[0], e.b[1] - e.a[1]];
      const options: { a: P; b: P }[] = (from.get(pk(e.b)) ?? []).filter((o) => !used.has(o));
      if (options.length > 1) options.sort((p, q) => turn(pd, p) - turn(pd, q));
      e = options[0];
    }
    const simple = simplify(pts);
    if (simple.length >= 3) loops.push(simple.map(([x, y]) => ({ x, y })));
  }
  return loops;
}

/* ---------- Validation ---------- */

export function validateMap(def: MapDef): string[] {
  const errs: string[] = [];
  if (!def || typeof def !== 'object') return ['Not a map.'];
  if (typeof def.name !== 'string' || !def.name.trim() || def.name.length > 40) errs.push('Name must be 1 to 40 characters.');
  if (!MAP_MODES.includes(def.mode)) errs.push(`Mode must be one of ${MAP_MODES.join(', ')}.`);
  if (!Array.isArray(def.tiles) || def.tiles.some((r) => typeof r !== 'string')) return [...errs, 'Tiles must be rows of text.'];
  /* the size and fill limits first, from the rows alone, before anything is parsed (shared/mapLimits.ts) */
  const over = mapLimitProblem(def);
  if (over) return [...errs, over.msg];
  const h = def.tiles.length;
  const w = Math.max(0, ...def.tiles.map((r) => r.length));
  if (!w || !h) errs.push('Map has no tiles.');
  for (const row of def.tiles) for (const c of row) if (!(c in LEGEND) && c !== ' ') { errs.push(`Unknown tile "${c}".`); break; }
  if (def.layers !== undefined) {
    /* multi-layer maps (mapLayers.ts) */
    if (!Array.isArray(def.layers) || def.layers.length > MAX_LAYERS - 1) errs.push(`A map can have ${MAX_LAYERS} layers at most.`);
    else for (const L of def.layers) {
      if (!L || (L.kind !== 'floor' && L.kind !== 'plane')) { errs.push('Each layer must be a floor or a plane.'); break; }
      if (L.name !== undefined && (typeof L.name !== 'string' || L.name.length > 24)) { errs.push('Layer names can be up to 24 characters.'); break; }
      if (!Array.isArray(L.tiles) || L.tiles.length !== h || L.tiles.some((r) => typeof r !== 'string' || r.length !== w)) { errs.push('Every layer must be the same size as the map.'); break; }
      const bad = L.tiles.join('').split('').find((c) => !(c in LEGEND) && c !== ' ');
      if (bad !== undefined) { errs.push(`Unknown tile "${bad}".`); break; }
    }
  }
  if (def.gravity !== undefined && (typeof def.gravity !== 'number' || def.gravity < 0 || def.gravity > 30)) errs.push('Gravity must be 0 to 30.');
  if (def.checkpoints !== undefined && def.checkpoints !== 'player' && def.checkpoints !== 'team') errs.push('Checkpoints must be player or team.');
  if (def.checkpointPick !== undefined && typeof def.checkpointPick !== 'boolean') errs.push('Pick on respawn must be on or off.');
  if (def.timedRuns !== undefined) {
    const t = def.timedRuns as TimedRuns | null;
    if (!t || (t.kind !== 'course' && t.kind !== 'race')) errs.push('Timed runs must be course or race.');
    else if (t.kind === 'race' && def.mode !== 'race') errs.push('Race timed runs need a Race map.');
    else if (t.kind === 'course' && def.mode !== 'ctf' && def.mode !== 'nf') errs.push('Course timed runs need a capture the flag or neutral flag map.');
    else if (t.sizes !== undefined && (!Array.isArray(t.sizes) || !t.sizes.length || t.sizes.some((n) => ![1, 2, 3, 4].includes(n)) || new Set(t.sizes).size !== t.sizes.length)) errs.push('Timed run boards are solo, duo, trio or quad.');
    else if (t.field !== undefined && t.field !== 'solo' && t.field !== 'any') errs.push('Race records count solo or with anyone.');
  }
  if (def.holdWin !== undefined && def.holdWin !== 1 && def.holdWin !== 2) errs.push('Win by hold time must be 1 or 2.');
  errs.push(...goalFieldErrors(def));
  { const t = cleanTags(def.tags); if (t.error) errs.push(t.error); }
  if (def.gravityStyle !== undefined && def.gravityStyle !== 'nimble' && def.gravityStyle !== 'box') errs.push('Gravity style must be nimble, box or the usual.');
  if (def.wallJump !== undefined && def.wallJump !== false) errs.push('Wall jump must be false (off) or left out (on).');
  if (def.jumps !== undefined && !(Number.isInteger(def.jumps) && def.jumps >= -1 && def.jumps <= 5)) errs.push('Jumps must be 0 to 5, or no limit.');
  if (def.padInstant !== undefined && def.padInstant !== true) errs.push('Instant pads must be on or left out.');
  if (def.viewZoom !== undefined && !(typeof def.viewZoom === 'number' && def.viewZoom >= 1 && def.viewZoom <= 2)) errs.push('View zoom must be 1 to 2.');
  if (def.puRotate !== undefined && (typeof def.puRotate !== 'object' || def.puRotate === null || Array.isArray(def.puRotate) || Object.entries(def.puRotate).some(([k, v]) => !/^\d{1,4},\d{1,4}$/.test(k) || typeof v !== 'number' || !(v >= 5 && v <= 30))))
    errs.push('Rotating powerups turn every 5 to 30 seconds.');
  if (def.tether !== undefined && def.tether !== 'optional' && def.tether !== 'locked') errs.push('Tethers must be optional or locked.');
  if (def.sling !== undefined && typeof def.sling !== 'boolean') errs.push('Team sling must be on or off.');
  if (def.classic !== undefined && def.classic !== true) errs.push('Classic must be on or off.');
  if (def.jump !== undefined && typeof def.jump !== 'boolean') errs.push('Jumping must be on or off.');
  if (def.boost !== undefined && typeof def.boost !== 'boolean') errs.push('Boost must be on or off.');
  errs.push(...terrainErrors(def));
  /* map scripts (shared/mapScript.ts): one that doesn't read can't be played or published */
  errs.push(...scriptErrors(def));
  if (def.abilities !== undefined && (typeof def.abilities !== 'object' || def.abilities === null || typeof def.abilities.set !== 'string' || !/^[a-z+]{4,40}$/.test(def.abilities.set))) errs.push('Abilities must name a set.');
  if (def.collisions !== undefined && def.collisions !== 'off' && def.collisions !== 'team' && def.collisions !== 'enemy') errs.push('Ball collisions must be off, teammates or enemies.');
  if (def.tagging !== undefined && typeof def.tagging !== 'boolean') errs.push('Tagging must be on or off.');
  if (def.stomp !== undefined && def.stomp !== 1 && def.stomp !== 2) errs.push('Stomp must be Pop or Bounce only.');
  if (def.puMystery !== undefined && typeof def.puMystery !== 'boolean') errs.push('Mystery powerups must be on or off.');
  if (def.puReroll !== undefined && typeof def.puReroll !== 'boolean') errs.push('Unclaimed powerups change must be on or off.');
  if (def.minimap !== undefined && typeof def.minimap !== 'boolean') errs.push('Minimap must be on or off.');
  if (def.chatBubbles !== undefined && typeof def.chatBubbles !== 'boolean') errs.push('Chat bubbles must be on or off.');
  { const why = mapPowerupsProblem(def.powerups, def.tiles.some((r) => r.includes('%')) || !!def.layers?.some((L) => L?.tiles?.some((r) => typeof r === 'string' && r.includes('%')))); if (why) errs.push(why); }
  if (def.tileRest !== undefined && (typeof def.tileRest !== 'object' || def.tileRest === null || Object.entries(def.tileRest).some(([k, v]) => !/^\d{1,4},\d{1,4}$/.test(k) || typeof v !== 'number' || !(v === -1 || (v >= 0 && v <= 600)))))
    errs.push('Tile timers must be 0 to 600 seconds, or once per game.');
  const numIn = (v: unknown, lo: number, hi: number) => v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi);
  if (def.buttonHold !== undefined && (typeof def.buttonHold !== 'object' || def.buttonHold === null || Object.values(def.buttonHold).some((v) => !numIn(v, -600, 600)))) errs.push('Button timers must be up to 600 seconds.');
  if (!numIn(def.buttonHoldAll, -600, 600) || !numIn(def.portalRestAll, 0, 600)) errs.push('Default timers must be 0 to 600 seconds.');
  if (def.portalRoute !== undefined && def.portalRoute !== null) {
    const pr = def.portalRoute as unknown;
    const rs = pr && typeof pr === 'object' && !Array.isArray(pr) ? Object.entries(pr as Record<string, unknown>) : null;
    if (!rs || rs.length > 256 || rs.some(([k, v]) => !/^(0|[1-9]\d{0,3}),(0|[1-9]\d{0,3})$/.test(k) || !(PORTAL_ROUTES as readonly unknown[]).includes(v))) errs.push('Portal picks must be Team, Player or Turn. Random is no pick set.');
    else if (rs.some(([k]) => { const [x, y] = k.split(',').map(Number); return routeExitCount(def, x, y) > PORTAL_ROUTE_MAX; })) errs.push(`A portal that picks by team, player or turn can have up to ${PORTAL_ROUTE_MAX} exits.`);
    else if (rs.some(([k]) => { const [x, y] = k.split(',').map(Number); return !routeExitsWhole(def, x, y); })) errs.push('A portal that picks by team, player or turn needs exits on whole tiles within the map.');
    else if (rs.length && def.layers?.length) errs.push('Portal picks work on maps without layers.');
  }
  if (def.spawnOpts !== undefined && (typeof def.spawnOpts !== 'object' || def.spawnOpts === null || Object.values(def.spawnOpts).some((o) => !o || !numIn(o.r, 0, 30) || !numIn(o.w, 0, 100)))) errs.push('Spawn radius must be 0 to 30 tiles and weight 0 to 100.');
  if (def.spawnAll !== undefined && (!def.spawnAll || !numIn(def.spawnAll.r, 0, 30) || !numIn(def.spawnAll.w, 0, 100))) errs.push('Spawn radius must be 0 to 30 tiles and weight 0 to 100.');
  const kinds = (v: unknown) => Array.isArray(v) && v.length <= POWERUPS.length && v.every((k) => (POWERUPS as readonly unknown[]).includes(k));
  if (def.puPick !== undefined && (typeof def.puPick !== 'object' || def.puPick === null || Array.isArray(def.puPick) || Object.entries(def.puPick).some(([k, v]) => !/^\d{1,4},\d{1,4}$/.test(k) || !kinds(v)))) errs.push('Powerup picks must be lists of powerups.');
  if (def.puPickAll !== undefined && !kinds(def.puPickAll)) errs.push('Powerup picks must be lists of powerups.');
  if (def.wallMat !== undefined && (typeof def.wallMat !== 'object' || Object.values(def.wallMat).some((v) => !(WALL_MATS as readonly unknown[]).includes(v)))) errs.push('Wall materials must be rubber, cushion, sticky, slick, metal or bouncy.');
  if (def.bouncy !== undefined && (typeof def.bouncy !== 'number' || def.bouncy < BOUNCY.min || def.bouncy > BOUNCY.max)) errs.push(`Bounciness must be ${BOUNCY.min} to ${BOUNCY.max}.`);
  if (def.objects !== undefined && (!Array.isArray(def.objects) || def.objects.length > OBJ_MAX)) errs.push(`A map can have ${OBJ_MAX} free objects at most.`);
  /* ball pits (shared/pit.ts): each pit ball is a body everyone's game runs and every snapshot may carry */
  if (defHasPit(def) && pitWanted(def) > pitCap(def)) errs.push(`A ${def.gravity ? 'gravity map' : 'map'} can have ${pitCap(def)} pit balls at most. This one has ${pitWanted(def)}: make the pit smaller or Sparse.`);
  /* the hazards pack (shared/traps.ts): settings by tile, and tracks (shared/movers.ts) of 2 or more points inside the
     map (the game ignores settings it doesn't know, and a rider whose track isn't there stays put) */
  if (def.traps !== undefined && (!def.traps || typeof def.traps !== 'object' || Array.isArray(def.traps) || Object.keys(def.traps).some((k) => !/^\d{1,4},\d{1,4}$/.test(k))))
    errs.push('Hazard settings must be by tile.');
  if (def.tracks !== undefined) {
    const inMap = (p: unknown) => Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number' && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[0] >= 0 && p[1] >= 0 && p[0] <= w && p[1] <= h;
    if (!Array.isArray(def.tracks) || def.tracks.length > TRACK_MAX) errs.push(`A map can have ${TRACK_MAX} tracks at most.`);
    else if (def.tracks.some((t) => !t || !Array.isArray(t.pts) || t.pts.length < 2 || t.pts.length > TRACK_PTS)) errs.push(`Each track needs 2 to ${TRACK_PTS} points.`);
    else if (def.tracks.some((t) => !t.pts.every(inMap))) errs.push('Every track point must be inside the map.');
  }
  if (def.drawn !== undefined) {
    if (!Array.isArray(def.drawn)) errs.push('Drawn walls must be a list.');
    else if (def.drawn.length > DRAWN_MAX) errs.push(`A map can have ${DRAWN_MAX} drawn walls at most.`);
    else for (let i = 0; i < def.drawn.length; i++) {
      const why = drawnProblem(def.drawn[i], w, h, def.tiles);
      if (why) { errs.push(`Drawn wall ${i + 1}: ${why}`); break; }
    }
    const flat = Array.isArray(def.drawn) ? cadBudget(def.drawn, w, h) : 0;
    if (flat > CAD_MAP_PTS) errs.push(`Drawn walls have too many points once curves are flattened (${flat}, ${CAD_MAP_PTS} at most).`);
  }
  /* map art (shared/mapArt.ts): looks only, but kept within its size cap */
  { const why = artProblem(def.art); if (why) errs.push(why); }
  if (errs.length) return errs;
  const m = parseMap(def);
  { const items = cleanDecor(def.art?.decor, m.w, m.h)?.items ?? []; if (items.length && decorClashes(m, items, lookalikeBox).length) errs.push('A decoration that looks like a play piece sits next to one. Move it away or pick another.'); }
  const count = (t: FeatureType, team?: Team) => m.features.filter((f) => f.type === t && (team === undefined || f.team === team)).length;
  /* (Reach the goal, shared/goal.ts: a spawn and a goal, no flags) */
  const goal = goalOn(def);
  if (goal) {
    errs.push(...goalNeeds(def));
  } else if (def.mode === 'ctf') {
    if (!count('flag', TEAM_RED) || !count('flag', TEAM_BLUE)) errs.push('Capture the flag needs a red flag and a blue flag.');
  } else if (def.mode === 'rally') {
    if (count('rally') !== 1) errs.push('Rally needs exactly one rally ball.');
    if (!count('endzone', TEAM_RED) || !count('endzone', TEAM_BLUE)) errs.push('Rally needs a red goal and a blue goal (end zones).');
  } else if (def.mode === 'egg' || def.mode === 'disc') {
    const what = def.mode === 'egg' ? 'Eggball' : 'Frisbee';
    if (count('egg') !== 1) errs.push(`${what} needs exactly one ${def.mode === 'egg' ? 'egg' : 'disc spot (the egg tile)'}.`);
    if (!count('endzone', TEAM_RED) || !count('endzone', TEAM_BLUE)) errs.push(`${what} needs a red and a blue end zone.`);
  } else if (def.mode === 'race') {
    const n = def.race?.lines?.length ?? 0;
    if (n < 2) errs.push('Race needs a start line and at least one checkpoint. Draw them with the Race course tool (Z).');
  } else if (def.mode === 'mini') {
    if (typeof def.mini !== 'string' || !/^[a-z0-9-]{2,24}$/.test(def.mini)) errs.push('A mini-game map needs its game (MapDef.mini).');
  } else if (def.mode === 'hang' || def.mode === 'infect' || def.mode === 'trails') {
    /* spawns are all these need (checked below) */
  } else if (def.mode === 'knock') {
    /* (a platform with void round it: shared/knock.ts) */
    errs.push(...knockNeeds(def));
  } else {
    if (!count('flag', 0)) errs.push('Neutral flag needs a neutral flag.');
    /* (won by hold time, shared/holdWin.ts: nobody scores, so no end zones) */
    if (!def.holdWin && (!count('endzone', TEAM_RED) || !count('endzone', TEAM_BLUE))) errs.push('Neutral flag needs a red and a blue end zone.');
  }
  const spawnOf = (team: Team) => m.spawns[team][0] ?? m.flags.find((f) => f.team === team) ?? m.features.find((f) => f.type === 'endzone' && f.team === homeZoneTeam(def, team));
  /* (Reach the goal: one spawn will do, either team's; a team without its own starts there too) */
  if (goal) { if (!spawnOf(TEAM_RED) && !spawnOf(TEAM_BLUE)) errs.push('Reach the goal needs a spawn.'); }
  else for (const team of [TEAM_RED, TEAM_BLUE] as Team[]) if (!spawnOf(team)) errs.push(`${team === 1 ? 'Red' : 'Blue'} needs a spawn or a flag.`);
  if (errs.length) return errs;
  /* Every flag must be reachable from each team's spawn. On a multi-layer map a cell is (layer, x, y): seen and the
     cells are indexed layer * w * h + y * w + x, stairs join a cell to the same cell on the layer above, and portals
     lead to their layer. */
  const views = m.layers ?? [m];
  const WH = m.w * m.h;
  /* free magnet blocks are walls too (shared/objects.ts) */
  const objWall = views.map((_, l) => objWallCells(m.objIx ?? null, l));
  const reach = (sx: number, sy: number, sl = 0) => {
    const seen = new Uint8Array(WH * views.length);
    const q = [sl * WH + sy * m.w + sx];
    seen[q[0]] = 1;
    const go = (l: number, x: number, y: number) => {
      const v = views[l];
      if (!v || x < 0 || y < 0 || x >= m.w || y >= m.h) return;
      const k = l * WH + y * m.w + x;
      if (seen[k] || isSolidChar(v.grid[y][x]) || objWall[l]?.has(y * m.w + x)) return;
      seen[k] = 1;
      q.push(k);
    };
    while (q.length) {
      const c = q.pop()!;
      const l = Math.floor(c / WH), cc = c - l * WH;
      const x = cc % m.w, y = (cc / m.w) | 0;
      const v = views[l];
      /* stairs: up from this one, down onto the one below */
      if (views.length > 1) {
        if (STAIR_CHARS.includes(v.grid[y][x])) go(l + 1, x, y);
        if (l > 0 && STAIR_CHARS.includes(views[l - 1].grid[y][x])) go(l - 1, x, y);
        if (l > 0 && STAIR_DOWN_CHARS.includes(v.grid[y][x])) go(l - 1, x, y);
        if (views[l + 1] && STAIR_DOWN_CHARS.includes(views[l + 1].grid[y][x])) go(l + 1, x, y);
      }
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= m.w || ny >= m.h) continue;
        const k = l * WH + ny * m.w + nx;
        if (seen[k]) continue;
        const ch = v.grid[ny][nx];
        if (isSolidChar(ch) || objWall[l]?.has(ny * m.w + nx)) continue;
        seen[k] = 1;
        q.push(k);
        /* portals carry you where they lead */
        for (const fi of v.byCell[ny * m.w + nx] ?? []) {
          const pf = m.features[fi];
          if (pf.type !== 'portal' || !pf.to) continue;
          for (const e of pf.exits ? pf.exits : [{ to: pf.to, toLayer: pf.toLayer }]) go(e.toLayer ?? 0, e.to[0], e.to[1]);
        }
      }
    }
    return seen;
  };
  const cellOf = (f: Feature) => (f.layer ?? 0) * WH + f.y * m.w + f.x;
  if (!m.gravity) {
    for (const team of [TEAM_RED, TEAM_BLUE] as Team[]) {
      /* (Reach the goal: a team with no spawn of its own starts at the other's, checked there) */
      const s = spawnOf(team);
      if (!s) continue;
      const seen = reach(s.x, s.y, s.layer ?? 0);
      for (const f of m.flags) if (!seen[cellOf(f)]) errs.push(`A flag can't be reached from the ${team === 1 ? 'red' : 'blue'} spawn.`);
      /* (Reach the goal: some cell of some goal box on the ground; layers and portals as walked) */
      if (goal && !m.layers?.length && !goalCellsOf(def, m.w, m.h).some((k) => seen[k])) errs.push(`The goal can't be reached from the ${team === 1 ? 'red' : 'blue'} spawn.`);
      if (def.mode === 'egg' || def.mode === 'disc') {
        const egg = m.features.find((f) => f.type === 'egg');
        if (egg && !seen[cellOf(egg)]) errs.push(`The egg can't be reached from the ${team === 1 ? 'red' : 'blue'} spawn.`);
        const goal = m.features.filter((f) => f.type === 'endzone' && f.team === goalZoneTeam(def, team));
        if (goal.length && !goal.some((f) => seen[cellOf(f)])) errs.push(`${team === 1 ? 'Red' : 'Blue'} can't reach the end zone it scores in.`);
      }
    }
  }
  for (const f of m.features) if (f.type === 'portal' && !f.to && !f.exit) { errs.push('Every portal needs a pair.'); break; }
  for (const f of m.features) if (f.type === 'portal' && (f.exits ?? (f.to ? [{ to: f.to, toLayer: f.toLayer }] : [])).some((e) => !views[e.toLayer ?? 0] || isSolidChar(views[e.toLayer ?? 0].grid[e.to[1]][e.to[0]]))) { errs.push('A portal leads into a wall.'); break; }
  if (views.length > 1) {
    /* stairs need a layer above, open where they lead; and every layer has to be somewhere a ball can get to */
    const top = views.length - 1;
    for (let l = 0; l < views.length; l++) for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
      const ch = views[l].grid[y][x];
      if (STAIR_DOWN_CHARS.includes(ch)) {
        if (l === 0) errs.push(`Stairs down on ${layerLabel(def, l)} lead nowhere: there's no layer below it.`);
        else if (isSolidChar(views[l - 1].grid[y][x]) || views[l - 1].grid[y][x] === ' ') errs.push(`Stairs down on ${layerLabel(def, l)} lead into a wall on ${layerLabel(def, l - 1)}.`);
        continue;
      }
      if (!STAIR_CHARS.includes(ch)) continue;
      if (l === top) errs.push(`Stairs on ${layerLabel(def, l)} lead nowhere: there's no layer above it.`);
      else if (isSolidChar(views[l + 1].grid[y][x]) || views[l + 1].grid[y][x] === ' ') errs.push(`Stairs on ${layerLabel(def, l)} lead into a wall on ${layerLabel(def, l + 1)}.`);
    }
    const s = spawnOf(TEAM_RED) ?? spawnOf(TEAM_BLUE);
    if (s) {
      const seen = reach(s.x, s.y, s.layer ?? 0);
      const other = spawnOf(TEAM_BLUE);
      if (other) { const s2 = reach(other.x, other.y, other.layer ?? 0); for (let i = 0; i < seen.length; i++) seen[i] |= s2[i]; }
      for (let l = 1; l < views.length; l++) if (!seen.subarray(l * WH, (l + 1) * WH).some((v) => v)) errs.push(`${layerLabel(def, l)} can't be reached: add stairs or a portal to it.`);
    }
  }
  return [...new Set(errs)];
}

/* signs: the longest note, and the saved form (trimmed text on valid keys, at most 200 signs) */
export const SIGN_MAX = 140;
/* a map's tether default as saved: 'optional', 'locked' or nothing */
export const cleanTether = (v: unknown): MapDef['tether'] => (v === 'optional' || v === 'locked' ? v : undefined);
/* a map's team sling default as saved: on, or nothing */
export const cleanSling = (v: unknown): MapDef['sling'] => (v === true ? true : undefined);
export const cleanClassic = (v: unknown): MapDef['classic'] => (v === true ? true : undefined);

export function cleanSigns(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const out: Record<string, string> = {};
  for (const [k, t] of Object.entries(v as Record<string, unknown>)) {
    if (Object.keys(out).length >= 200) break;
    if (!/^\d{1,4},\d{1,4}$/.test(k) || typeof t !== 'string') continue;
    /* line breaks and tabs become spaces first, then any other control or direction characters go */
    const text = t.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim().slice(0, SIGN_MAX);
    if (text) out[k] = text;
  }
  return Object.keys(out).length ? out : undefined;
}

/* what a button can be linked to: gates, bombs, button walls, lasers and spike traps (a track: the cell of its first point) */
export const LINK_TARGETS = 'gkhj@dDUIJK¦¨£';
/* MapDef.portalRoute's picks, and the most exits a routed portal can have (portalroute.rs ROUTE_MAX) */
export type PortalRoute = 'team' | 'turn' | 'player';
const PORTAL_ROUTES: readonly PortalRoute[] = ['team', 'turn', 'player'];
export const PORTAL_ROUTE_MAX = 8;
/* portalRoute as saved: known picks by valid "x,y" keys (at most 256), or nothing */
export function cleanRoutes(v: unknown): Record<string, PortalRoute> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, PortalRoute> = {};
  for (const [k, r] of Object.entries(v as Record<string, unknown>)) {
    if (Object.keys(out).length >= 256) break;
    if (/^(0|[1-9]\d{0,3}),(0|[1-9]\d{0,3})$/.test(k) && (PORTAL_ROUTES as readonly unknown[]).includes(r)) out[k] = r as PortalRoute;
  }
  return Object.keys(out).length ? out : undefined;
}
/* a routed portal's distinct one-way trips from the ground (portalroute.rs map_ok counts the same) */
function routeExitCount(def: Pick<MapDef, 'oneWay'>, x: number, y: number): number {
  const seen = new Set<string>();
  for (const [a, b] of def.oneWay ?? []) if (a[0] === x && a[1] === y && !(a[2] ?? 0)) seen.add(`${b[0]},${b[1]},${b[2] ?? 0}`);
  return seen.size;
}
/* every exit of the portal at x,y has whole-number cells within 1e9 (portalroute.rs map_ok and rustPortalRouteOk refuse
   the same: allowed 12,5; forbidden 2^60, 1e21 and 1.5) */
function routeExitsWhole(def: Pick<MapDef, 'oneWay'>, x: number, y: number): boolean {
  const ok = (v: unknown) => v === undefined || v === null ? true : typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 1e9;
  for (const [a, b] of def.oneWay ?? []) if (a[0] === x && a[1] === y && !(a[2] ?? 0) && !(Array.isArray(b) && typeof b[0] === 'number' && typeof b[1] === 'number' && ok(b[0]) && ok(b[1]) && ok(b[2]))) return false;
  return true;
}
/* oneWayWeight as saved: positive finite numbers up to 1000 by valid keys, or nothing */
export function cleanWeights(v: unknown): Record<string, number> | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (/^\d+,\d+(:\d)?>\d+,\d+(:\d)?$/.test(k) && typeof n === 'number' && Number.isFinite(n) && n > 0) out[k] = Math.min(1000, n);
  }
  return Object.keys(out).length ? out : undefined;
}
/* MapDef.holes as saved: only real settings, clamped (a reach snaps to a preset; the game's own is left out) */
export function cleanHoles(v: unknown): MapDef['holes'] {
  if (!v || typeof v !== 'object') return undefined;
  const out: NonNullable<MapDef['holes']> = {};
  for (const [k, o] of Object.entries(v as Record<string, { k?: unknown; r?: unknown; push?: unknown }>)) {
    if (!/^\d+,\d+$/.test(k) || !o || typeof o !== 'object') continue;
    const e: { k?: number; r?: number; push?: boolean } = {};
    if (typeof o.k === 'number' && Number.isFinite(o.k) && o.k !== 1) e.k = Math.max(0.25, Math.min(3, o.k));
    if (typeof o.r === 'number' && Number.isFinite(o.r) && snapPreset(HOLE_RADII, o.r) !== HOLE_RADIUS) e.r = snapPreset(HOLE_RADII, o.r);
    if (e.k !== undefined || e.r !== undefined || e.push) out[k] = e;
  }
  return Object.keys(out).length ? out : undefined;
}

/* Per-piece settings: the presets the editor offers. Conveyor speed and bumper kick are multiples of the game's own
   (PHYS conveyorAccel, bumperKick; 1 is today's), a hole's reach is in tiles (HOLE_RADIUS is the game's). A saved
   value snaps to the nearest preset, so the server, prediction and every screen read the same number. */
export const CONVEYOR_SPEEDS = [0.5, 1, 1.75, 2.5] as const;
export const BUMPER_KICKS = [0.6, 1, 1.4, 1.8] as const;
/* the hole strength presets the inspector offers (MapDef.holes k; any saved k from 0.25 to 3 still works) */
export const HOLE_PULLS = [0.5, 1, 2, 3] as const;
export const HOLE_RADII = [2.5, 3.5, 4.5, 5.5] as const;
/* the game's own reach, in tiles */
export const HOLE_RADIUS: number = PHYS.holeRadius;
export const snapPreset = (list: readonly number[], v: number) => list.reduce((b, x) => (Math.abs(x - v) < Math.abs(b - v) ? x : b), list[0]);
/* a cell's setting from one of those records, snapped; undefined when it isn't set */
function presetAt(rec: Record<string, number> | undefined, x: number, y: number, list: readonly number[]): number | undefined {
  const v = rec?.[`${x},${y}`];
  return typeof v === 'number' && Number.isFinite(v) ? snapPreset(list, v) : undefined;
}
/* a conveyor's speed multiple (1 when the map doesn't set it) */
export const conveyorSpeedAt = (def: Pick<MapDef, 'conveyorSpeed'> | undefined, x: number, y: number) => presetAt(def?.conveyorSpeed, x, y, CONVEYOR_SPEEDS) ?? 1;
/* MapDef.conveyorSpeed or bumperKick as saved: valid keys, snapped to a preset, 1 (the default) left out */
export function cleanPresets(v: unknown, list: readonly number[]): Record<string, number> | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (!/^\d+,\d+$/.test(k) || typeof n !== 'number' || !Number.isFinite(n)) continue;
    const s = snapPreset(list, n);
    if (s !== 1) out[k] = s;
  }
  return Object.keys(out).length ? out : undefined;
}
/* MapDef.tileTeam as saved: valid keys, teams 1 to 4 */
export function cleanTileTeam(v: unknown): Record<string, number> | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) if (/^\d+,\d+$/.test(k) && (n === 1 || n === 2 || n === 3 || n === 4)) out[k] = n;
  return Object.keys(out).length ? out : undefined;
}
/* a tile's own team (MapDef.tileTeam), 0 when it has none */
export const tileTeamAt = (def: Pick<MapDef, 'tileTeam'> | undefined, x: number, y: number): number => {
  const t = def?.tileTeam?.[`${x},${y}`];
  return t === 1 || t === 2 || t === 3 || t === 4 ? t : 0;
};
/* a one-way trip's key in oneWayWeight */
/* (multi-layer maps: a cell off the ground adds ":layer") */
const cellKey = (c: readonly (number | undefined)[]) => `${c[0]},${c[1]}${c[2] ? `:${c[2]}` : ''}`;
const oneWayKey = (a: readonly (number | undefined)[], b: readonly (number | undefined)[]) => `${cellKey(a)}>${cellKey(b)}`;

/* How a portal works: both ways, a one-way entrance, or only somewhere other portals lead. */
export type PortalKind = 'two' | 'in' | 'out';
export const portalKind = (f: { to?: unknown; twoWay?: boolean }): PortalKind => (f.twoWay ? 'two' : f.to ? 'in' : 'out');

/* Neutral flag: the color of the end zone a team scores in, and of the one it defends (its home end). */
export const goalZoneTeam = (def: MapDef, team: Team): Team => (def.scoreIn === 'own' ? team : otherTeam(team));
export const homeZoneTeam = (def: MapDef, team: Team): Team => (def.scoreIn === 'own' ? otherTeam(team) : team);

/* a map's size limits, tiles a side (the editor's New and Size, and resizing) */
export const MAP_SIDE_MIN = 3, MAP_SIDE_MAX = MAP_SIDE_LIMIT;
export const DRAFT_MAX = 1_900_000;
export function draftShapeError(m: { tiles?: unknown }): string | null {
  const t = m.tiles;
  if (!Array.isArray(t) || !t.length || t.some((r) => typeof r !== 'string')) return 'Tiles must be rows of text.';
  if (t.length > MAP_SIDE_MAX || (t as string[]).some((r) => r.length > MAP_SIDE_MAX)) return `Maps can be at most ${MAP_SIDE_MAX} by ${MAP_SIDE_MAX} tiles.`;
  for (const row of t as string[]) for (const c of row) if (!(c in LEGEND) && c !== ' ') return `Unknown tile "${c}".`;
  return null;
}
export function blankMap(w = 30, h = 20): MapDef {
  const tiles: string[] = [];
  for (let y = 0; y < h; y++) {
    let row = '';
    for (let x = 0; x < w; x++) row += x === 0 || y === 0 || x === w - 1 || y === h - 1 ? '#' : '.';
    tiles.push(row);
  }
  return { id: 'new', name: 'Untitled', author: '', mode: 'ctf', tiles, links: [], portals: [] };
}

const DECOR_BIG = new Set(['flag', 'spawn', 'portal', 'checkpoint', 'exit', 'egg', 'rally', 'endzone', 'whitehole']);
export function decorKeepClear(m: ParsedMap): Uint8Array {
  const W = m.w, H = m.h, busy = new Uint8Array(W * H);
  const stamp = (cx: number, cy: number, r: number) => {
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(H - 1, Math.ceil(cy + r)); y++)
      for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(W - 1, Math.ceil(cx + r)); x++) busy[y * W + x] = 1;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = m.grid[y][x];
    if (c !== '.' && !isSolidChar(c) && !isVoidChar(c) && !isDiagChar(c)) stamp(x, y, 1);
  }
  for (const f of m.features) stamp(f.x, f.y, DECOR_BIG.has(f.type) ? 2 : 1);
  const def = m.def as MapDef & Record<string, unknown>;
  for (const key of ['objects', 'contraptions', 'marks'] as const) {
    const list = def[key];
    if (Array.isArray(list)) for (const o of list as { x?: unknown; y?: unknown; w?: unknown; h?: unknown }[]) {
      if (typeof o?.x === 'number' && typeof o?.y === 'number') stamp(o.x, o.y, 2 + Math.max(Number(o.w) || 0, Number(o.h) || 0) / 2);
    }
  }
  for (const key of ['traps', 'pieceOpts', 'signs', 'tileTeam'] as const) {
    const rec = def[key];
    if (rec && typeof rec === 'object' && !Array.isArray(rec)) for (const k of Object.keys(rec)) {
      const [x, y] = k.split(',').map(Number);
      if (Number.isFinite(x) && Number.isFinite(y)) stamp(x, y, key === 'traps' ? 2 : 1);
    }
  }
  return busy;
}
/* the placed props (their index) whose box (tiles, from boxOf; null: not checked) covers a keep-clear cell */
export function decorClashes(m: ParsedMap, items: readonly DecorItem[], boxOf: (it: DecorItem) => [number, number, number, number] | null, busy = decorKeepClear(m)): number[] {
  const out: number[] = [];
  items.forEach((it, i) => {
    const b = boxOf(it);
    if (!b) return;
    /* (a sliver of an edge doesn't count: a prop may touch a margin's border) */
    for (let y = Math.max(0, Math.floor(b[1] + 0.1)); y <= Math.min(m.h - 1, Math.ceil(b[3] - 0.1) - 1); y++)
      for (let x = Math.max(0, Math.floor(b[0] + 0.1)); x <= Math.min(m.w - 1, Math.ceil(b[2] - 0.1) - 1); x++) if (busy[y * m.w + x]) return void out.push(i);
  });
  return out;
}
/* a look-alike's box: centred on its anchor, turned boxes taken whole */
function lookalikeBox(it: DecorItem): [number, number, number, number] | null {
  const wh = DECOR_LOOKALIKE[it[0]];
  if (!wh) return null;
  const k = it[3] / 100, r = Math.max(wh[0], wh[1]) * k / 2, x = it[1] / DECOR_Q, y = it[2] / DECOR_Q;
  const [hw, hh] = it[4] % 180 === 0 ? [wh[0] * k / 2, wh[1] * k / 2] : it[4] % 90 === 0 ? [wh[1] * k / 2, wh[0] * k / 2] : [r, r];
  return [x - hw, y - hh, x + hw, y + hh];
}
