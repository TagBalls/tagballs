/* Units: 1 world unit = 1 tile. The renderer draws a tile at TILE_PX (times zoom). */

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

/* bomb-reach-5: the Rolling Bomb's reach in tiles (PHYS.blastRadius, both sets; server-rs base.rs PHYS_CLASSIC copies
   it). One number to change: the room's base.rs, the bots' brain_rs/consts.rs and the reach_test follow it by hand */
const ROLLING_BOMB_RADIUS = 5;

/* Physics in tiles. 1 m = 2.5 tiles (a 40 px tile is 0.4 m at 100 px per meter); Box2D's own tolerances are scaled
 to match through Settings.lengthUnitsPerMeter. Values come from measuring the genre's reference game in play. */
export const UNITS_PER_METER = 2.5;
/* The reference game's Box2D damps a ball by v·(1 − dt·d) each step; planck damps by v / (1 + dt·d). This is the
 planck value that slows a ball exactly as much per step. */
const sameDamping = (d: number) => d / (1 - d * DT);
export const PHYS = {
  ballRadius: 0.475, /* 0.19 m */
  /* Self-propelled movement, per axis, so diagonals are faster. 1.5 m/s² and 2.5 m/s. */
  accel: 3.75,
  maxSpeed: 6.25,
  damping: sameDamping(0.5),
  /* Balls spin: friction against walls and each other turns sliding into roll (and back), so a glancing hit
     loses some speed along the wall and a spinning ball kicks off the next thing it touches. */
  angularDamping: sameDamping(0.5),
  ballFriction: 0.5,
  wallFriction: 0.5,
  wallRestitution: 0.2,
  /* rubber walls (=) send you back with most of your speed (0.95 felt a touch too bouncy) */
  rubberRestitution: 0.85,
  ballRestitution: 0.2,
  /* cushion walls (~) soak up a hit: no bounce at all, and little friction so you can still slide along them */
  cushionRestitution: 0,
  cushionFriction: 0.05,
  velocityIterations: 8,
  positionIterations: 3,

  /* Grip powerup: quicker acceleration, same top speed. */
  /* measured in the reference game: ac 0.031 m/s per tick (normally 0.025) */
  gripAccel: 4.65,
  gripMaxSpeed: 6.25,
  /* Own-team speed tile */
  /* measured: ac 0.037 m/s per tick and ms 5 m/s on your own team's tile */
  speedTileMax: 12.5,
  /* 1: a boost taken on (or just off) your team's tiles carries their extra speed, the "super boost"; 0: it doesn't
     (a custom-game rule, TagBalls physics only; Classic boosts set a fixed speed anyway) */
  superBoost: 1,
  speedTileAccel: 5.55,

  /* A boost adds about 6.8 m/s along the direction of travel. */
  /* measured: +7.0 m/s */
  boostImpulse: 17.5,
  boostRadius: 0.32,
  boostTo: 0,
  /* Juke Juice on your own team's tile (TagBalls: no better than the tile alone) */
  gripSpeedTileAccel: 5.55,
  /* about 9 m/s to a ball touching it (3.6× top speed), 4 m/s at the edge */
  /* measured: 11 m/s at the center falling off in a straight line to nothing at 2.8 m, every ball (the one that set
     it off too); it goes off when a ball's center comes within 0.335 m */
  bombRadius: 7,
  bombImpulse: 27.5,
  bombTrigger: 0.84,
  /* the push when Rally's ball goes in (kept at the old bomb size) */
  goalRadius: 3.0,
  goalImpulse: 9.6,
  blastRadius: ROLLING_BOMB_RADIUS,
  blastImpulse: 14.1,
  /* the shove a pop gives the balls near it: popImpulse tiles/s at the popped ball, falling in a straight line to
     nothing at popRadius, straight away from it. TagBalls: only a flag carrier's pop shoves (everyone near), plus the
     popper's poost off a Tagball pop (physics.ts poost). popAll 1 (Classic): every pop shoves every ball near. */
  popRadius: 2.2,
  popImpulse: 6,
  popAll: 0,
  /* a ball coming out of a portal shoves the other balls near the exit, like a pop (0 = none: TagBalls) */
  portalShoveRadius: 0,
  portalShoveImpulse: 0,
  /* Spikes are a 10-point star; the hit test is that exact drawn outline (see hazards.ts). */
  /* measured: a spike pops you when your center is 0.33 m (0.82 tiles) away, the same from every side */
  spikeOuter: 0.345,
  spikeInner: 0.24,
  spikePoints: 10,
  /* A closed gate pops a ball touching its tile; this tiny inset only stops a ball sliding along the wall beside it
     (Box2D lets balls sink about half a pixel into walls). */
  gateInset: 0.015,
  /* measured: grabs happen at 0.33 m between centers */
  flagRadius: 0.345,
  powerupRadius: 0.35,
  buttonRadius: 0.22,
  portalRadius: 0.2,

  /* Rally: the big neutral ball, built like the reference game's: 0.39 m across the middle, twice a player's density
     (about 8× a player's mass), bouncy, spins with friction, same damping as players */
  puckRadius: 0.975,
  puckDensity: 2,
  puckDamping: sameDamping(0.5),
  puckRestitution: 0.6,
  puckFriction: 0.5,

  /* Floors: ice glides (little grip, little drag); mud drags (slow top speed, heavy drag) */
  iceAccel: 0.38,
  iceDamping: 0.04,
  /* spin-outs: on ice above this speed, pushing against your motion only half grips and the rest skids you sideways */
  iceSpinSpeed: 3.6,
  iceSpinGrip: 0.86,
  iceSpinTurn: 0.32,
  mudMax: 0.6,
  mudDamping: 2.2,
  /* Water (?, shared/water.ts): wading on a top-down map, swimming on a gravity map. Every water number is scaled by
     the tile's depth (WATER_DEPTHS: Shallow 0.6, Normal 1, Deep 1.5). Wading: top speed waterMax of normal (65%),
     acceleration waterAccel, drag waterDamping (between plain floor's 0.5 and mud's 2.2), so a ball creeps up to about
     4 tiles/s; anything faster than that (rolling in at full speed, a boost, a bomb) bleeds off waterSurge per second
     on top, so you carry in about a tile and a boost dies within a few. */
  waterMax: 0.65,
  waterAccel: 0.9,
  waterDamping: 0.7,
  waterSurge: 2.5,
  /* Swimming (gravity maps): buoyancy lifts with (1 + waterBuoy) of gravity on a fully sunk ball, so a still ball
     floats up slowly and rides with its top out; drag waterSwimDamping; up and down swim at waterSwimAccel up to
     waterSwimMax tiles/s; up with your top out of the water jumps you out at waterJumpOut of a jump */
  waterBuoy: 0.15,
  waterSwimDamping: 1.2,
  waterSwimAccel: 12,
  waterSwimMax: 4.5,
  waterJumpOut: 1,
  /* falling (or diving) in faster than you swim: the extra up or down speed bleeds off this much per second, so a
     fall from 8 tiles (about 11.5 tiles/s going in) stops about 3.5 tiles under the surface, not at the bottom */
  waterPlunge: 7,
  /* Sand (§, shared/sand.ts): a floor that drags a bit harder than water, scaled by the tile's depth (SAND_DEPTHS: Light
     0.6, Normal 1, Deep 1.5). Top-down: top speed sandMax of normal, acceleration sandAccel, drag sandDamping, and
     anything faster bleeds off sandSurge per second (a boost dies in a couple of tiles). Gravity maps: a soft floor.
     The sand holds a ball up in proportion to how far it has sunk (all of gravity at sandSink × depth of its height
     under the surface, up to sandHold g), with sandSinkDamp of up and down damping in it, so a ball rides a little
     sunk in; sandPlunge brakes a fast fall into it; a jump out is sandJump of a full jump. */
  sandMax: 0.62,
  sandAccel: 0.8,
  sandDamping: 0.85,
  sandSurge: 3.5,
  sandSink: 0.2,
  sandHold: 3,
  sandSinkDamp: 14,
  sandPlunge: 18,
  sandJump: 0.9,
  /* Ball pit (°, shared/pit.ts): a ball whose middle is in a pit on a gravity map can swim up through the pit balls at
     pitSwimAccel up to pitSwimMax, and gets its air jump back there */
  pitSwimAccel: 9,
  pitSwimMax: 3.5,
  /* and down dives you through them, at pitDiveAccel up to pitDiveMax */
  pitDiveAccel: 18,
  pitDiveMax: 5,

  /* Flying (ramps are real slopes now, shared/ramps.ts: you leave one at your own speed, no launch formula). In the air
     you keep your momentum, can't steer, and pass over spikes, gates, boosts and other balls; walls still stop you.
     rampMaxLift: a hard landing's fall speed for the thud's loudness (sound.ts). */
  rampMaxLift: 10,
  airGravity: 26,
  airDamping: 0.05,

  /* ---- Map pieces: bumpers, conveyors and black holes (one place to tune them) ---- */
  /* Bumper (O): a round post this wide (radius, in tiles). A ball touching it leaves at least this fast straight away
     from it (tiles/s; top speed is 6.25, a boost adds 17.5), then the post rests for that ball this many ticks. */
  bumperRadius: 0.3,
  bumperKick: 13,
  bumperCooldown: 15,
  /* Conveyor floor (8 4 6 2): a steady push along its arrow, in tiles/s². A resting ball creeps up to about
     accel / damping = 5 tiles/s; rolling against it you still make about 2.5 tiles/s. */
  conveyorAccel: 2.5,
  holeRadius: 3.5,
  holePull: 14,
  holeNear: 0.6,
  holeLaw: 0,
  holePop: 1,
  /* Sticky walls (gravity maps): touching one's side or underside grips you. A sticky wall (&) holds you still; a
     slick one ($) lets you slide down at gripGravity of gravity, no faster than gripSlideMax tiles/s. While gripping you
     press into it at gripStick of gravity, so you stay on an underside too. A grip refreshes your jumps as if you'd
     landed: up jumps you off the wall (wallJumpSide out, wallJumpSpeed up), and your air jump is there again after.
     Pressing away or down lets go; a ball moving away from the wall faster than gripLetGo tiles/s (as off a wall jump)
     isn't caught. */
  gripGravity: 0.15,
  gripSlideMax: 2,
  gripStick: 0.3,
  wallJumpSpeed: 8.4,
  wallJumpSide: 5,
  gripLetGo: 2,
  stickyRestitution: 0.05,
  stickyZone: 0.3,
  stickyPull: 0.7,
  slickPull: 0.5,
  stickyDrag: 0.85,
  slickDrag: 0.35,
  stickySnap: 0.6,
  /* Checkpoint (c, gravity maps): a ball this close to its center (plus the ball's radius) unlocks it */
  checkpointRadius: 0.35,

  /* Respawns land at a random clear spot this close to a spawn tile */
  spawnSpread: 1.6,

  /* Gravity maps */
  gravityAccel: 6.5,
  gravityMaxSpeed: 6.5,
  gravityDamping: 0.15,
  jumpSpeed: 8.4,
  /* classic gravity's second jump, as measured in the reference game: on a fresh press, refused while you're still
     rising faster than about half a jump's speed (2.1 of 4.4 m/s there), allowed at any falling speed, and it adds a
     full jump's push to whatever you're doing. Two jumps until you land. */
  airJumpMaxRise: 4.0,
  airJumpSpeed: 8.4,
  /* let go of up while rising faster than this and you keep only this much: a tap is a short hop (about a tile at
     gravity 10), holding gives the full jump */
  jumpCutSpeed: 4.2,
} as const;

/* portal-shove-4 (RoomInfo.ps): the Classic set's portal exit shove a room before it plays; the page predicts this
   where the room says no ps (client.ts applyRules). Not a number, so the bots' constants file leaves it out */
export const PORTAL_SHOVE_BEFORE = { portalShoveRadius: 1.5, portalShoveImpulse: 5.44 } as const;
/* bomb-reach-5 (RoomInfo.br): the Rolling Bomb's reach a room before it plays (both sets); the page predicts and rings
   this where the room says no br */
export const ROLLING_BOMB_BEFORE = { blastRadius: 4.25 } as const;
/* the Bomb item's reach in tiles (server-rs items.rs ITEM_BOMB_RADIUS): the Rolling Bomb's push (PHYS.blastImpulse at
   the ball) falling in a straight line to nothing here. It kept 4.25 when bomb-reach-5 took the Rolling Bomb to 5 */
export const ITEM_BOMB_RADIUS = 4.25;

export const PHYS_CLASSIC: { readonly [K in keyof typeof PHYS]: number } = {
  ...PHYS,
  boostTo: 18.75,
  /* a boost takes you at 0.335 m between centers: the pad's 30 px sprite plus the ball */
  boostRadius: 0.36,
  /* Juke Juice on a team tile: 0.043 m/s per tick (2.58 m/s²) */
  gripSpeedTileAccel: 6.45,
  /* a portal takes you at 0.34 m between centers, like boosts and powerups */
  portalRadius: 0.375,
  /* every pop (any cause) shoves every live ball within 1.4 m (3.5 tiles), the popper and teammates too:
     1.56 × (1.4 − d) m/s, so 2.18 m/s (5.46 tiles/s) at the popped ball, nothing at 3.5 tiles */
  popRadius: 3.5,
  popImpulse: 5.46,
  popAll: 1,
  portalShoveRadius: 4,
  portalShoveImpulse: 5.5,
  holeRadius: 3.5,
  holePull: 56.25,
  holeLaw: 1,
  holePop: 1,
  holeNear: 0,
};

export const TIMING = {
  respawnTicks: 3 * TICK_RATE,
  /* after grabbing a flag the carrier can't be tagged for a moment, so grabs in a crowd aren't hopeless */
  grabShield: 15, /* 0.25 s, as in the genre's reference game */
  /* a bomb set off by a closed gate gives this long before a gate can pop you; a Rolling Bomb set off by a gate, a
     spike or a black hole's middle, this long before any of them can (server-rs bombsave.rs, bomb-spike; 48 before it) */
  gatePass: 60, /* 1 s */
  /* the outline of where a ball will respawn shows this long before it does */
  spawnWarn: 50,
  boostCooldown: 10 * TICK_RATE,
  bombCooldown: 30 * TICK_RATE,
  powerupRespawn: 60 * TICK_RATE,
  powerupFirstSpawn: 60 * TICK_RATE,
  powerupDuration: 20 * TICK_RATE,
  /* timed doors (t opens first, T shuts first): open this long, then shut this long, over and over. The last
     doorWarn ticks before shutting it blinks. A ball inside a door when it shuts pops, as on a gate. */
  doorOpen: 3 * TICK_RATE,
  doorShut: 3 * TICK_RATE,
  doorWarn: TICK_RATE,
  /* both ends rest after a trip */
  portalCooldown: 20 * TICK_RATE,
  jumpCooldown: 12,
  startCountdown: 10 * TICK_RATE,
  /* a brand-new public game: longer, so everyone has connected and the server has warmed up before play starts */
  firstCountdown: 10 * TICK_RATE,
  /* the end screen (scores, chat, map vote) before the next game starts */
  endScreen: 40 * TICK_RATE, /* the end screen opens about 9 s in (after the winning-cap finale and replay), leaving 30 s */
} as const;

export const TEAM_RED = 1;
export const TEAM_BLUE = 2;
export const TEAM_SPEC = 0;
/* 4-team games (shared/fourTeams.ts, switch shared/fourTeamsLive.ts): green and gold join red and blue */
export const TEAM_GREEN = 3;
export const TEAM_GOLD = 4;
export type Team = 0 | 1 | 2 | 3 | 4;
/* (red and blue swap; green and gold have no single "other" team: 0) */
export const otherTeam = (t: Team): Team => (t === TEAM_RED ? TEAM_BLUE : t === TEAM_BLUE ? TEAM_RED : 0);
export const teamName = (t: Team) => (t === TEAM_RED ? 'Red' : t === TEAM_BLUE ? 'Blue' : t === TEAM_GREEN ? 'Green' : t === TEAM_GOLD ? 'Gold' : 'Spectator');

/* Input bitmask */
export const KEY_UP = 1;
export const KEY_DOWN = 2;
export const KEY_LEFT = 4;
export const KEY_RIGHT = 8;
/* Space: your Space powerups (moves and bombs) in the order you picked them up (POWER_GROUPS, spaceKind) */
export const KEY_ACTION = 16;
/* (32 and 64: the ability keys, shared/abilitySets.ts KEY_AB1/KEY_AB2) */
/* Jump (protocol 19, shared/air.ts HOP): the Jump key, Settings > Keys (default Space, shared with the action key). A
   fresh press hops, even holding an action powerup. */
export const KEY_JUMP = 128;
/* Boost (protocol 19, shared/boost.ts): held, it spends the boost meter to accelerate */
export const KEY_BOOST = 256;
/* Items (shared/items.ts): the Item key, Settings > Keys (default H). A fresh press spends one use of the item you hold. */
export const KEY_ITEM = 1024;
/* (2048: Ability 3, shared/abilitySets.ts KEY_AB3) */

export const POWERUPS = ['grip', 'blast', 'hunter', 'freeze', 'invis', 'shrink', 'grow', 'light', 'dash', 'magnet', 'repel', 'bouncy', 'brake', 'oil', 'mine', 'blink', 'swap', 'grapple', 'shock', 'sitter', 'triple', 'walljump', 'glide', 'pound', 'jet', 'slowmo', 'heavy', 'rocket', 'spin'] as const;
export type PowerupKind = (typeof POWERUPS)[number];
export const CLASSIC_POWERUPS: readonly PowerupKind[] = ['grip', 'blast', 'hunter'];
export const OPT_IN_POWERUPS: readonly PowerupKind[] = ['swap', 'blink'];
/* powerups only a map that places them gives (its own pool, MapDef.powerups): never a default, an extra or a host's
   switch (server-rs rules.rs MAP_ONLY_PU; spinrocket.rs) */
export const MAP_ONLY_POWERUPS: readonly PowerupKind[] = ['rocket', 'spin'];
export const EXTRA_POWERUPS: readonly PowerupKind[] = POWERUPS.filter((k) => !CLASSIC_POWERUPS.includes(k) && !OPT_IN_POWERUPS.includes(k) && !MAP_ONLY_POWERUPS.includes(k));
export const POWERUP_INFO: Record<PowerupKind, { name: string; desc: string }> = {
  grip: { name: 'Juke Juice', desc: 'Much quicker acceleration.' },
  blast: { name: 'Rolling Bomb', desc: 'Saves you from a tag by blasting every ball near you away, teammates too. Press Space to set it off early.' },
  hunter: { name: 'TagBall', desc: 'Touch any enemy to pop them.' },
  freeze: { name: 'Freeze Bomb', desc: 'Freezes nearby enemies solid for 1.5 s. Saves you from a tag. Press Space to set it off early.' },
  invis: { name: 'Cloak', desc: 'Enemies can\'t see you unless they\'re close.' },
  shrink: { name: 'Shrink', desc: 'A smaller ball, harder to catch.' },
  grow: { name: 'Grow', desc: 'A bigger, heavier ball that shoves harder.' },
  light: { name: 'Feather', desc: 'Lighter: quicker off the mark, easier to knock around.' },
  dash: { name: 'Dash', desc: 'Two quick bursts the way you\'re going. Press Space.' },
  magnet: { name: 'Magnet', desc: 'Pulls nearby enemies toward you.' },
  repel: { name: 'Repel', desc: 'Pushes nearby enemies away.' },
  bouncy: { name: 'Bounce', desc: 'You bounce off walls and balls much harder.' },
  brake: { name: 'Brakes', desc: 'Hold Space to stop hard.' },
  oil: { name: 'Oil', desc: 'Press Space to drop an oil slick. Enemies on it slide and leave an oily trail. Your team never slips on it.' },
  mine: { name: 'Mine', desc: 'Press Space to drop a mine. It blows up when an enemy comes close.' },
  blink: { name: 'Blink', desc: 'Two short jumps the way you\'re going, even through walls. Press Space.' },
  swap: { name: 'Swap', desc: 'Press Space to trade places with the nearest enemy you can see. Flags go with whoever holds them.' },
  grapple: { name: 'Grapple', desc: 'Press Space to hook the nearest wall the way you\'re going and swing on the rope. Space again lets go.' },
  shock: { name: 'Shock', desc: 'Press Space to zap nearby enemies. They can\'t steer for 1.5 s.' },
  sitter: { name: 'Sitter', desc: 'Press Space to drop a block behind you. It blocks everyone and holds a button down.' },
  triple: { name: 'Triple Jump', desc: 'Two more jumps in the air. Gravity maps only.' },
  walljump: { name: 'Wall Jump', desc: 'Touch a wall in the air and press up to kick off it. Gravity maps only.' },
  glide: { name: 'Glide', desc: 'Hold up while falling to float down slowly and drift farther. Gravity maps only.' },
  pound: { name: 'Ground Pound', desc: 'Press down in the air to slam down. Landing knocks balls away and breaks crumbling floors. Gravity maps only.' },
  jet: { name: 'Jet Burst', desc: 'Three bursts upward. Press Space. Gravity maps only.' },
  slowmo: { name: 'Slow-mo', desc: 'Press Space to slow nearby enemies to a crawl for 2.5 s.' },
  heavy: { name: 'Heavy', desc: 'Hold Space to turn heavy: you shove hard and hardly budge. 3 s in all.' },
  rocket: { name: 'Rocket', desc: 'Hold Space to fly the way you aim. Fuel refills on the ground.' },
  spin: { name: 'Spin dash', desc: 'Hold Space to spin up, let go to zoom the way you aim. Three dashes.' },
};
export const GRAVITY_POWERUPS: readonly PowerupKind[] = ['triple', 'walljump', 'glide', 'pound', 'jet'];

const POWER_GROUPS: readonly { id: string; name: string; kinds: readonly PowerupKind[]; space?: number }[] = [
  { id: 'move', name: 'Space moves', kinds: ['dash', 'blink', 'grapple', 'brake', 'swap', 'oil', 'sitter', 'jet', 'heavy', 'rocket', 'spin'], space: 1 },
  { id: 'bomb', name: 'Bombs', kinds: ['blast', 'freeze', 'shock', 'mine', 'slowmo'], space: 2 },
  { id: 'size', name: 'Size', kinds: ['shrink', 'grow'] },
  { id: 'weight', name: 'Weight', kinds: ['grow', 'light'] },
  { id: 'field', name: 'Fields', kinds: ['magnet', 'repel', 'invis'] },
];
/* The Space powerups held, in the order Space uses them (held: still on; at: the tick or time each was picked up, or
   sent to the back): first in, first out across the move and bomb slots; a tie goes to the move. */
export function spaceOrder(held: (k: PowerupKind) => boolean, at: (k: PowerupKind) => number = () => 0): PowerupKind[] {
  const out: PowerupKind[] = [];
  for (const g of POWER_GROUPS) if (g.space) for (const k of g.kinds) if (held(k)) out.push(k);
  return out.sort((a, b) => at(a) - at(b));
}

/* Tuning for the shock floor and the extra powerups, all in one place (ticks are 1/60 s, distances in tiles). */
export const POWER = {
  /* Shock floor (z): rolling onto it paralyzes you this long (your keys do nothing and you glide as on ice); it can't
     paralyze you again until you've been off it this long */
  shockStun: 48, /* 0.8 s */
  shockRearm: 30, /* 0.5 s */
  /* Freeze Bomb: enemies within this radius are frozen solid this long (they stop dead and stay put; physics.ts) */
  freezeTicks: 90, /* 1.5 s */
  freezeRadius: 4.25,
  shockTicks: 90, /* 1.5 s */
  shockRadius: 4.25,
  /* a carrier's Shock set off by a tag: this long the carrier can't be popped (server-rs room.rs POWER_SHOCK_SAFE) */
  shockSafe: 30, /* 0.5 s */
  slowTicks: 150, /* 2.5 s */
  slowRadius: 4.5,
  slowMax: 0.45,
  slowAccel: 0.45,
  slowBleed: 12,
  heavyTicks: 180, /* 3 s */
  /* Cloak: an enemy sees you once your centers are this close, and loses you again past cloakHide (no flicker at the
     edge). Teammates and spectators always see you, faded. */
  cloakReveal: 2,
  cloakHide: 2.5,
  /* Shrink and Grow: the ball's radius as a share of normal. Shrink keeps your normal mass (it only makes you
     smaller); Grow keeps the density, so the bigger ball is heavier (1.35² ≈ 1.8× the mass) and shoves harder. */
  shrinkScale: 0.7,
  growScale: 1.35,
  /* Feather: this share of your mass, and this much quicker acceleration (top speed stays) */
  lightDensity: 0.5,
  lightAccel: 1.35,
  /* Dash: charges; the burst (tiles/s added the way you're going, up to top speed plus this); rest between dashes */
  dashCharges: 2,
  dashSpeed: 11,
  dashCooldown: 24, /* 0.4 s */
  /* Blink: charges; how far a blink takes you (tiles, center to center, straight through walls, to the farthest
     clear spot on the line); rest between blinks */
  blinkCharges: 2,
  blinkDist: 4,
  blinkCooldown: 30, /* 0.5 s */
  magnetRadius: 5,
  magnetPull: 9,
  repelRadius: 5,
  repelPush: 18,
  /* Bounce: how much speed you keep off walls and other balls (normal is 0.2) */
  bouncyRestitution: 0.9,
  /* Brakes: holding the action key slows you this hard (tiles/s²): top speed (6.25) to a stop in about 0.3 s */
  brakeDecel: 21,
  oilCharges: 3,
  oilRadius: 1.5,
  oilTicks: 480, /* 8 s */
  oilyStep: 8,
  oilySteps: 15, /* about 2 s */
  trailTicks: 150, /* 2.5 s */
  /* Mine: arms this long after it's dropped, then goes off when an enemy's center comes this close, or by itself
     after mineLife; it pushes like a map bomb (bombRadius, bombImpulse), nobody pops */
  mineArm: 42, /* 0.7 s */
  mineTrigger: 1.5,
  mineLife: 600, /* 10 s */
  /* a powerup's length as a share of the game's powerup length (20 s by default; custom games set it); 1 if not listed */
  /* Swap: the nearest enemy this close (tiles, center to center) with a clear line between you; afterwards neither
     ball can be tagged for swapSafe ticks */
  swapRange: 8,
  swapSafe: 18, /* 0.3 s */
  length: { invis: 0.9, shrink: 1.5, grow: 1.5, magnet: 0.75, repel: 0.75, brake: 1.5, light: 1.5, bouncy: 1.5, oil: 0.75 } as Partial<Record<PowerupKind, number>>,
} as const;
/* the shock floor's tile */
export const SHOCK_TILE = 'z';
/* the water tile (shared/water.ts) */
export const WATER_TILE = '?';
/* the sand tile (shared/sand.ts) and the ball pit's tile (shared/pit.ts) */
export const SAND_TILE = '§';
export const PIT_TILE = '°';

/* Tethers (shared/tether.ts, a custom-game rule or a map's default): an elastic rope between two teammates, in tiles
   and tiles/s². Slack up to `rest`; from there a spring pulls the two together (relative pull `spring` per tile of
   stretch, plus `damping` per tile/s they move apart), and at `max` it goes taut: they can't get further apart. Past
   `max` (a portal, a swap, a respawn) it reels them in at up to `reel` tiles/s, and past `snap` it doesn't act at all
   (Optional tethers break there). A ball held by a sticky wall is an anchor: the rope moves only the other one.
   `reach`: the Tether key attaches to the nearest free teammate this close. */
export const TETHER = {
  rest: 3,
  max: 6,
  snap: 9,
  spring: 6,
  damping: 1.5,
  bias: 10,
  reel: 4,
  reach: 5,
} as const;

export const TEAM_MECH = {
  grapple: { range: 8, life: 240, charges: 3, slack: 0.6, minLen: 1.2, breakPast: 3, cooldown: 12 },
  sling: { touch: 0.12, windup: 15, speed: 15, cooldown: 90 },
  guard: { reach: 9, shield: 30, rearm: 120 },
  shuffle: { every: 60 * 60, warn: 2 * 60, safe: 30 },
  pad: { radius: 0.25, rest: 90 },
} as const;

export const GRAV_PU = {
  tripleAir: 2, tripleHigh: 0.8, wallSide: 0.6, wallGrace: 6,
  glideFall: 2, glideBrake: 40, glideAccel: 9, glideMax: 1.3,
  poundSpeed: 22, poundKeep: 0.15, poundRadius: 3.2, poundImpulse: 14, poundLift: 4,
  jetCharges: 3, jetSpeed: 11, jetCooldown: 18,
} as const;

export const SITTER = { half: 0.42, gap: 0.06, life: 20 * 60, charges: 3, most: 3 } as const;

export const MAX_PLAYERS_PER_TEAM = 12;
/* The rally ball travels in snapshots under this id. */
export const PUCK_ID = 250;
/* Mars balls: a rally ball tile (Q) on any map but a rally one is a neutral heavy ball anyone can push (the classic
   game's mars ball), with the rally ball's body (physics.ts createPuck). Up to MARS_MAX a map, in map order, each
   in snapshots under MARS_ID0 + its index (251 is the egg; players are 1 to 249). */
const MARS_ID0 = 252;
export const MARS_MAX = 4;
export const isMarsId = (id: number) => id >= MARS_ID0 && id < MARS_ID0 + MARS_MAX;
/* the rally ball or a mars ball: a big ball nobody plays */
export const isBigBall = (id: number) => id === PUCK_ID || (id >= MARS_ID0 && id < MARS_ID0 + MARS_MAX);
export const DEFAULT_TEAM_SIZE = 4;
