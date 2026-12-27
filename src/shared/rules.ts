/* Custom rules for private games: the host's advanced settings (movement, boosts, powerups, respawns, flags).
 A room keeps only the values that differ from the defaults, so an empty object is today's game exactly. The server
 cleans whatever the host sends (cleanRules) and both the room and every client's prediction turn the same values
 into physics with physFor, so prediction never fights the server. Public games never have any. */
import { BB_RAM_LIVE } from './boostballPlusLive';
import { CLASSIC_POWERUPS, EXTRA_POWERUPS, GRAVITY_POWERUPS, MAP_ONLY_POWERUPS, OPT_IN_POWERUPS, POWERUPS, PHYS, PHYS_CLASSIC, POWER, POWERUP_INFO, TIMING, TICK_RATE, type PowerupKind } from './constants';
import { BOOST_LIVE } from './boostLive';
import { FOUR_TEAMS_LIVE } from './fourTeamsLive';
import { BOXY_LIVE } from './boxyLive';
import { MAP_PU_ON } from './mapPuLive';
import { minimap2dLive } from './minimapLive';
import { cleanMapPowerups } from './mapPowerups';
import { ARROWS_TILT_LIVE } from './arrowsTiltLive';
import { ARROW_FX_RULE_NAMES, ARROW_HP_RULE_NAMES } from './arrowAim';
import { PU_ENTER_LIVE } from './puEnterLive';
import { FLAG_MARKS_LIVE } from './flagMarksLive';

export type Phys = { readonly [K in keyof typeof PHYS]: number };
export type Timing = { readonly [K in keyof typeof TIMING]: number };

export type RuleKey =
  | 'physics'
  | 'accel' | 'topSpeed' | 'bounce' | 'jump' | 'jumpHeight' | 'airTags' | 'doubleJump' | 'classicWalls' | 'boost' | 'shape' | 'boxy' | 'wallJump'
  | 'boostPower' | 'superBoost' | 'boostRespawn' | 'bombRespawn'
  | 'puLength' | 'puRespawn' | 'puFirst'
  | 'respawn' | 'otRespawn' | 'spawnPick' | 'lives'
  | 'overtime' | 'clutch' | 'otJuke' | 'kiss' | 'tether' | 'sling' | 'guard' | 'shuffle' | 'spares'
  | 'collide' | 'tagging' | 'stomp' | 'ffa' | 'selfPop' | 'holdWin' | 'minimap' | 'chatBubbles' | 'respawnTimers' | 'flagMarks' | 'eventMsgs'
  | 'raceLaps' | 'raceStyle' | 'raceTeams' | 'gravRace' | 'spleefRegrow' | 'infectSlow' | 'infectHold' | 'trailSecs' | 'trailWins' | 'discStall' | 'bbDemo' | 'eggAnswer' | 'knockWins' | 'knockTeams' | 'teams' | 'miniTeams'
  /* (Heavyweights, shared/heavyweights.ts) */
  | 'hwWins' | 'hwTeams'
  | 'extraPu' | 'puPreview' | 'puMystery' | 'puPickup' | 'items' | `pu_${PowerupKind}`
  | 'abilities' | 'abRope' | 'abReel' | 'abFuel' | 'abDeadly' | 'abArrowFx' | 'abHp';

/* only the settings that differ from the default; on/off settings are 1 or 0 */
export type Rules = Partial<Record<RuleKey, number>>;

export type RuleGroup = 'Mode' | 'Movement' | 'Boosts' | 'Powerups' | 'Extra powerups' | 'Respawns' | 'Flags and rules' | 'Abilities';
export const RULE_GROUPS: readonly RuleGroup[] = ['Mode', 'Movement', 'Boosts', 'Powerups', 'Extra powerups', 'Respawns', 'Flags and rules', 'Abilities'];

export interface RuleDef {
  key: RuleKey;
  group: RuleGroup;
  label: string;
  def: number;
  min: number;
  max: number;
  step: number;
  /* '%' of normal, seconds, a switch, or one of a few named choices (options, by value) */
  unit: '%' | 's' | 'on' | 'pick';
  options?: readonly string[];
  /* a short line under the label, for rules whose name alone doesn't say what they do */
  tip?: string;
  /* the 'Mode' group: the map mode this setting belongs to (shown only for a map of that mode; shared/modes.ts) */
  mode?: string;
  /* and for a mini-game map, the game (shared/minis) */
  mini?: string;
  /* not shown anywhere yet (an unfinished setting: shared/boostLive.ts) */
  hidden?: boolean;
}

export const PHYSICS_NAMES = ['Classic', 'TagBalls'] as const;
/* extra powerups off unless a host turns them on (and so never in public games) */
export const DEFAULT_OFF_PU: readonly PowerupKind[] = ['grow', 'light', 'shrink', 'mine', 'bouncy', 'invis', 'brake', 'magnet', 'repel', 'heavy'];
const EXTRA_PU_NAMES = ['With TagBalls physics', 'Always', 'Never'] as const;
/* Tethers (shared/tether.ts): the map's own setting (MapDef.tether, off when it has none), or the host's */
const TETHER_NAMES = ['Map default', 'Off', 'Optional', 'Locked'] as const;
/* Team sling (shared/teamMech.ts): the map's own setting (MapDef.sling, off when it has none), or the host's */
const SLING_NAMES = ['Map default', 'Off', 'On'] as const;
/* Jump (shared/air.ts hopOn): the map's own Jumping (MapDef.jump), or the host's; never on gravity maps */
const JUMP_NAMES = ['Map default', 'On', 'Off'] as const;
/* Mini-game rules (shared/ballRules.ts): the map's own setting (MapDef.collisions, MapDef.tagging; on when it has none),
   or the host's */
const COLLIDE_NAMES = ['Map default', 'On', 'Off', 'Teammates pass through', 'Enemies pass through'] as const;
const TAGGING_NAMES = ['Map default', 'On', 'Off'] as const;
/* Stomp (server-rs stomp.rs): the map's own (MapDef.stomp 1 Pop, 2 Bounce only; off when it has none), or the host's;
   gravity maps only */
const STOMP_NAMES = ['Map default', 'Off', 'Pop', 'Bounce only'] as const;
/* Mystery powerups (shared/puMystery.ts): the map's own setting (MapDef.puMystery, shown when it has none), or the host's */
const PU_SHOW_NAMES = ['Map default', 'Shown', 'Mystery'] as const;
/* Powerup pickup (shared/puEnterLive.ts puRollIn): taken by rolling into the orb, or by any ball over it, the old way */
const PU_PICKUP_NAMES = ['Roll in', 'Over it'] as const;
/* Spare balls (shared/spares.ts): how many each team gets */
/* Hold-time win (shared/holdWin.ts): the map's own setting (MapDef.holdWin, off when it has none), or the host's */
const HOLD_WIN_NAMES = ['Map default', 'Off', 'Longest hold', 'Longest hold, or over half'] as const;
/* Lives (shared/lives.ts): off, or 1 to 9 */
const LIVES_NAMES = ['Off', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const SPARE_NAMES = ['None', '1 a team', '2 a team', '3 a team', '4 a team', '5 a team', '6 a team', '7 a team', '8 a team'] as const;

const sec = (ticks: number) => ticks / TICK_RATE;
/* (abilities' choices: shared/abilities.ts keeps the sets; plain names here so rules.ts stays free of physics) */
const AB_RULE_NAMES = ['Map default', 'Off', 'Grapple', 'Heavy', 'Grapple and heavy', 'Thrusters', 'Arrows', 'Grapple and arrows', 'Heavy and arrows', 'Thrusters and arrows'] as const;
const AB_ROPE_NAMES = ['Short', 'Normal', 'Long'] as const;
const AB_REEL_NAMES = ['Off', 'Up and down', 'Pulls in'] as const;
const AB_MAP_NAMES = ['Map default', 'Off', 'On'] as const;
const AB_FUEL_NAMES = ['Map default', 'Infinite', 'Limited'] as const;
/* Ball shape (shared/shapes.ts SHAPE_NAMES; plain names here so rules.ts stays free of physics) */
export const SHAPE_RULE_NAMES = ['Ball', 'Cube', 'Football', 'Triangle', 'Star'] as const;
/* Box movement (shared/boxy.ts boxyOn): the map's own (MapDef.gravityStyle 'box'), or the host's */
const BOXY_RULE_NAMES = ['Map default', 'On', 'Off'] as const;
/* Wall jump (shared/wallJump.ts wallJumpOn): the map's own (on unless MapDef.wallJump is false), or the host's (plain
   names here: wallJump.ts imports this file) */
const WALL_JUMP_RULE_NAMES = ['Map default', 'On', 'Off'] as const;
/* Race (shared/modes.ts): how it's run */
export const RACE_STYLE_NAMES = ['Race', 'Race with powerups', 'Time trial'] as const;

export const RULE_DEFS: readonly RuleDef[] = [
  /* the new modes' own settings (shared/modes.ts), each shown only on a map of its mode */
  { key: 'raceLaps', group: 'Mode', mode: 'race', label: 'Laps', def: 3, min: 1, max: 20, step: 1, unit: 'pick', options: Array.from({ length: 21 }, (_, i) => `${i} ${i === 1 ? 'lap' : 'laps'}`) },
  { key: 'raceStyle', group: 'Mode', mode: 'race', label: 'Race', def: 0, min: 0, max: 2, step: 1, unit: 'pick', options: RACE_STYLE_NAMES, tip: 'Time trial: no bumping, best lap wins at the clock.' },
  { key: 'raceTeams', group: 'Mode', mode: 'race', label: 'Team race', def: 0, min: 0, max: 1, step: 1, unit: 'on', tip: 'Places score for your team. Off: everyone races for themselves.' },
  /* a gravity race on a Reach the goal map (shared/gravRaceLive.ts, server-rs goal.rs): set by the course sheet's Race,
     never in a settings panel; dropped by cleanRules while the switch is off */
  { key: 'gravRace', group: 'Mode', mode: 'goal', label: 'Race', def: 0, min: 0, max: 1, step: 1, unit: 'on', hidden: true },
  { key: 'spleefRegrow', group: 'Mode', mode: 'mini', mini: 'spleef', label: 'Floor grows back', def: 0, min: 0, max: 20, step: 5, unit: 'pick', options: ['Never', '', '', '', '', 'After 5 s', '', '', '', '', 'After 10 s', '', '', '', '', 'After 15 s', '', '', '', '', 'After 20 s'] },
  { key: 'infectSlow', group: 'Mode', mode: 'infect', label: 'Zombies slower', def: 0, min: 0, max: 1, step: 1, unit: 'on' },
  /* hold to turn (server-rs infect.rs, feat infect-hold): balls pass through each other (ballRules.ts modeCollide) and a
     zombie must stay on you this long to turn you */
  { key: 'infectHold', group: 'Mode', mode: 'infect', label: 'Hold to turn', def: 0, min: 0, max: 3, step: 1, unit: 'pick', options: ['Off', '0.5 s', '1 s', '2 s'], tip: 'Zombies must stay on you to turn you' },
  { key: 'trailSecs', group: 'Mode', mode: 'trails', label: 'Trail length', def: 4, min: 1, max: 15, step: 0.5, unit: 's', tip: 'How long a trail stays solid.' },
  { key: 'trailWins', group: 'Mode', mode: 'trails', label: 'Rounds to win', def: 5, min: 1, max: 15, step: 1, unit: 'pick', options: Array.from({ length: 16 }, (_, i) => String(i)) },
  /* Knockout (shared/knock.ts) */
  { key: 'knockWins', group: 'Mode', mode: 'knock', label: 'Rounds to win', def: 5, min: 1, max: 15, step: 1, unit: 'pick', options: Array.from({ length: 16 }, (_, i) => String(i)) },
  /* (with 4-team games live, shared/fourTeams.ts: Off, 2, 3 or 4 teams; a saved 1 is still two teams) */
  FOUR_TEAMS_LIVE
    ? { key: 'knockTeams', group: 'Mode', mode: 'knock', label: 'Teams', def: 0, min: 0, max: 3, step: 1, unit: 'pick', options: ['Off', '2', '3', '4'], tip: 'The last team on wins the round. Off: everyone for themselves.' }
    : { key: 'knockTeams', group: 'Mode', mode: 'knock', label: 'Teams', def: 0, min: 0, max: 1, step: 1, unit: 'on', tip: 'Red against blue: the last team on wins the round. Off: everyone for themselves.' },
  /* Light trails with 3 or 4 teams (shared/fourTeams.ts) */
  { key: 'teams', group: 'Mode', mode: 'trails', label: 'Teams', def: 2, min: 2, max: 4, step: 1, unit: 'pick', options: ['', '', '2', '3', '4'], ...(FOUR_TEAMS_LIVE ? {} : { hidden: true, max: 2 }) },
  /* and Paint the floor */
  { key: 'miniTeams', group: 'Mode', mode: 'mini', mini: 'paint', label: 'Teams', def: 2, min: 2, max: 4, step: 1, unit: 'pick', options: ['', '', '2', '3', '4'], ...(FOUR_TEAMS_LIVE ? {} : { hidden: true, max: 2 }) },
  /* Heavyweights (shared/heavyweights.ts) */
  { key: 'hwWins', group: 'Mode', mode: 'mini', mini: 'heavyweights', label: 'Rounds to win', def: 3, min: 1, max: 15, step: 1, unit: 'pick', options: Array.from({ length: 16 }, (_, i) => String(i)) },
  { key: 'hwTeams', group: 'Mode', mode: 'mini', mini: 'heavyweights', label: 'Teams', def: 0, min: 0, max: 1, step: 1, unit: 'on', tip: 'Red against blue: the last team on wins the round. Off: everyone for themselves.' },
  { key: 'discStall', group: 'Mode', mode: 'disc', label: 'Throw within', def: 3, min: 1, max: 10, step: 0.5, unit: 's' },
  /* Boostball (shared/minis/groupH.ts): ramming a ball hard from behind or the side pops it for a moment (on by default
     with boostballPlusLive.ts BB_RAM_LIVE) */
  { key: 'bbDemo', group: 'Mode', mode: 'mini', mini: 'boostball', label: 'Ram pops', def: BB_RAM_LIVE ? 1 : 0, min: 0, max: 1, step: 1, unit: 'on', tip: 'Ram a ball hard from behind or the side to pop it for 3 s.' },
  /* Eggball overtime's answer (server-rs eggot.rs): after a score, the other team has one try and only a Raptor Boat ties it */
  { key: 'eggAnswer', group: 'Mode', mode: 'egg', label: 'Raptor Boat answer', def: 1, min: 0, max: 1, step: 1, unit: 'on', tip: 'Overtime: after a score, the other team gets one try to tie with a Raptor Boat. Off: next score wins.' },
  { key: 'physics', group: 'Movement', label: 'Physics', def: 0, min: 0, max: 1, step: 1, unit: 'pick', options: PHYSICS_NAMES },
  { key: 'accel', group: 'Movement', label: 'Acceleration', def: 100, min: 50, max: 200, step: 5, unit: '%' },
  { key: 'topSpeed', group: 'Movement', label: 'Top speed', def: 100, min: 50, max: 200, step: 5, unit: '%' },
  { key: 'bounce', group: 'Movement', label: 'Bounciness', def: 100, min: 0, max: 400, step: 10, unit: '%' },
  /* Jump (shared/air.ts HOP, hopOn): Space hops on top-down maps; Map default keeps the map's Jumping */
  { key: 'jump', group: 'Movement', label: 'Jump', def: 0, min: 0, max: 2, step: 1, unit: 'pick', options: JUMP_NAMES, tip: 'The Jump key (Space) hops over balls, spikes and holes. Not on gravity maps.' },
  /* Jump height (shared/air.ts hopLift): how high a hop goes, % of normal (0.69 tiles); the time in the air grows with
     its square root. Only matters where Jump is on. */
  { key: 'jumpHeight', group: 'Movement', label: 'Jump height', def: 100, min: 50, max: 300, step: 10, unit: '%' },
  /* Air tags (shared/air.ts airTagsOn, physics.ts airMeet): balls in the air at about the same height bump and tag */
  { key: 'airTags', group: 'Movement', label: 'Air tags', def: 1, min: 0, max: 1, step: 1, unit: 'on', tip: 'Two balls in the air bump and tag. Off, they pass through.' },
  /* Double jump (server-rs engine/, the Jump 3D rule): one more jump in the air, on a fresh press */
  { key: 'doubleJump', group: 'Movement', label: 'Double jump', def: 1, min: 0, max: 1, step: 1, unit: 'on', tip: 'One more jump in the air. Off, one jump only.', hidden: true },
  { key: 'classicWalls', group: 'Movement', label: 'Classic walls', def: 0, min: 0, max: 1, step: 1, unit: 'on', tip: 'Slow wall hits do not bounce, as in the classic game.', hidden: true },
  /* Boost (shared/boost.ts boostOn): a meter you spend to speed up past top speed, refilled by boost pads; Map default
     keeps the map's own (MapDef.boost) */
  { key: 'boost', group: 'Movement', label: 'Boost', def: 0, min: 0, max: 2, step: 1, unit: 'pick', options: JUMP_NAMES, tip: 'Hold the Boost key (Shift) to speed up. Pads fill the meter. Not on gravity maps.', ...(BOOST_LIVE ? {} : { hidden: true }) },
  /* Ball shape (shared/shapes.ts): everyone plays this shape, a real body that spins and tumbles; mini-games keep the ball */
  { key: 'shape', group: 'Movement', label: 'Ball shape', def: 0, min: 0, max: SHAPE_RULE_NAMES.length - 1, step: 1, unit: 'pick', options: SHAPE_RULE_NAMES, tip: 'Everyone plays this shape. It spins and tumbles off walls and balls. Not in mini-games.' },
  /* Box movement (shared/boxy.ts): gravity maps play a small box with platformer controls */
  { key: 'boxy', group: 'Movement', label: 'Box movement', def: 0, min: 0, max: 2, step: 1, unit: 'pick', options: BOXY_RULE_NAMES, tip: 'Gravity maps: a small box that never rolls. Quick to run and stop, jumps off walls.', ...(BOXY_LIVE ? {} : { hidden: true }) },
  /* Wall jump (shared/wallJump.ts): on gravity maps, push into a wall in the air to slide, jump to kick off it; the Wall
     Jump powerup is a Wall stick with it. Map default: on unless the map switches it off (MapDef.wallJump) */
  { key: 'wallJump', group: 'Movement', label: 'Wall jump', def: 0, min: 0, max: 2, step: 1, unit: 'pick', options: WALL_JUMP_RULE_NAMES, tip: 'Gravity maps: push into a wall in the air to slide down it, jump to kick off it.' },
  { key: 'boostPower', group: 'Boosts', label: 'Boost power', def: 100, min: 25, max: 250, step: 5, unit: '%' },
  { key: 'superBoost', group: 'Boosts', label: 'Super boosts off team tiles', def: 1, min: 0, max: 1, step: 1, unit: 'on' },
  { key: 'boostRespawn', group: 'Boosts', label: 'Boost respawn', def: sec(TIMING.boostCooldown), min: 1, max: 60, step: 1, unit: 's' },
  { key: 'bombRespawn', group: 'Boosts', label: 'Bomb respawn', def: sec(TIMING.bombCooldown), min: 1, max: 120, step: 1, unit: 's' },
  { key: 'puLength', group: 'Powerups', label: 'Powerup length', def: sec(TIMING.powerupDuration), min: 5, max: 60, step: 1, unit: 's' },
  { key: 'puRespawn', group: 'Powerups', label: 'Powerup respawn', def: sec(TIMING.powerupRespawn), min: 5, max: 180, step: 5, unit: 's' },
  { key: 'puFirst', group: 'Powerups', label: 'First powerups', def: sec(TIMING.powerupFirstSpawn), min: 0, max: 180, step: 5, unit: 's' },
  /* an empty powerup orb shows the powerup coming next, and its countdown (players can still hide it in Settings) */
  { key: 'puPreview', group: 'Powerups', label: 'Show next powerup', def: 0, min: 0, max: 1, step: 1, unit: 'on' },
  /* Mystery: every orb is a "?" until someone grabs it (no next-powerup preview then) */
  { key: 'puMystery', group: 'Powerups', label: 'Powerups', def: 0, min: 0, max: 2, step: 1, unit: 'pick', options: PU_SHOW_NAMES, tip: 'Mystery: every orb is a ? until someone grabs it.' },
  { key: 'puPickup', group: 'Powerups', label: 'Powerup pickup', def: 0, min: 0, max: 1, step: 1, unit: 'pick', options: PU_PICKUP_NAMES, tip: 'Roll in: take it by rolling into it. Over it: any ball on it takes it, even as it appears.', ...(PU_ENTER_LIVE ? {} : { hidden: true }) },
  /* item pads (shared/items.ts): the map's pads give items with a few uses each; off, they're gone */
  { key: 'items', group: 'Powerups', label: 'Item pads', def: 1, min: 0, max: 1, step: 1, unit: 'on', tip: 'The map’s item pads. Off, they’re gone.' },
  /* powerups that are off unless switched on here (constants.ts OPT_IN_POWERUPS: Swap), whatever the physics */
  ...OPT_IN_POWERUPS.map((k): RuleDef => ({ key: `pu_${k}`, group: 'Powerups', label: POWERUP_INFO[k].name, def: 0, min: 0, max: 1, step: 1, unit: 'on' })),
  { key: 'extraPu', group: 'Extra powerups', label: 'Extra powerups', def: 1, min: 0, max: 2, step: 1, unit: 'pick', options: EXTRA_PU_NAMES },
  ...EXTRA_POWERUPS.map((k): RuleDef => ({ key: `pu_${k}`, group: 'Extra powerups', label: POWERUP_INFO[k].name, def: DEFAULT_OFF_PU.includes(k) ? 0 : 1, min: 0, max: 1, step: 1, unit: 'on' })),
  { key: 'respawn', group: 'Respawns', label: 'Respawn delay', def: sec(TIMING.respawnTicks), min: 0, max: 10, step: 0.5, unit: 's' },
  { key: 'otRespawn', group: 'Respawns', label: 'Longer in overtime', def: 1, min: 0, max: 1, step: 1, unit: 'on' },
  /* while popped, numbers show over your team's spawn points: click one or press its number (no pick: a random one) */
  { key: 'spawnPick', group: 'Respawns', label: 'Choose your spawn', def: 0, min: 0, max: 1, step: 1, unit: 'on', tip: 'While popped, click a spawn point or press its number.' },
  /* Lives (shared/lives.ts): each pop costs one; at none you're out and watch until the next game */
  { key: 'lives', group: 'Respawns', label: 'Lives', def: 0, min: 0, max: 9, step: 1, unit: 'pick', options: LIVES_NAMES, tip: 'Each pop costs a life. Out of lives, you watch.' },
  { key: 'overtime', group: 'Flags and rules', label: 'Overtime', def: 1, min: 0, max: 1, step: 1, unit: 'on' },
  /* Clutch time (shared/clutch.ts): at the buzzer, a team one behind that holds the flag (or the egg) plays on until that
     carry ends, 30 s at most; capture the flag, neutral flag and Eggball */
  { key: 'clutch', group: 'Flags and rules', label: 'Clutch time', def: 1, min: 0, max: 1, step: 1, unit: 'on', tip: 'At the buzzer, a team one behind with the flag plays on until that carry ends, up to 30 s.' },
  { key: 'otJuke', group: 'Flags and rules', label: 'Juke Juice in overtime', def: 1, min: 0, max: 1, step: 1, unit: 'on' },
  { key: 'kiss', group: 'Flags and rules', label: 'Carriers pop on touch', def: 1, min: 0, max: 1, step: 1, unit: 'on' },
  /* mini games (shared/ballRules.ts): races, obstacle courses and parkour, where balls pass through or nobody pops */
  { key: 'collide', group: 'Flags and rules', label: 'Ball collisions', def: 0, min: 0, max: 4, step: 1, unit: 'pick', options: COLLIDE_NAMES, tip: 'Off, balls pass through each other. Walls and map pieces work as always.' },
  { key: 'tagging', group: 'Flags and rules', label: 'Tagging', def: 0, min: 0, max: 2, step: 1, unit: 'pick', options: TAGGING_NAMES, tip: 'Off, touching an enemy never pops anyone. Spikes and gates still do.' },
  { key: 'stomp', group: 'Flags and rules', label: 'Stomp', def: 0, min: 0, max: 3, step: 1, unit: 'pick', options: STOMP_NAMES, tip: 'Gravity maps: land on an enemy to pop them. Bounce only stuns them instead.' },
  /* free for all (shared/ballRules.ts ffaOn): teammates tag each other too, flag carriers included */
  { key: 'ffa', group: 'Flags and rules', label: 'Free for all', def: 0, min: 0, max: 1, step: 1, unit: 'on', tip: 'Anyone can tag anyone, teammates too.' },
  /* your own Pop key pops your ball (shared/selfPop.ts): a self-pop, nobody's tag; custom games and maps only */
  { key: 'selfPop', group: 'Flags and rules', label: 'Pop yourself', def: 0, min: 0, max: 1, step: 1, unit: 'on', tip: 'The Pop yourself key (O) pops your own ball.' },
  { key: 'holdWin', group: 'Flags and rules', label: 'Win by hold time', def: 0, min: 0, max: 3, step: 1, unit: 'pick', options: HOLD_WIN_NAMES, tip: 'Longest time holding the flag wins. Over half: holding past half the clock wins at once.' },
  /* an elastic rope between teammates: Optional (the Tether key ropes you to the nearest teammate and lets go) or
     Locked (paired at spawn, no letting go) */
  { key: 'tether', group: 'Flags and rules', label: 'Tethers', def: 0, min: 0, max: 3, step: 1, unit: 'pick', options: TETHER_NAMES },
  /* team mechanics (shared/teamMech.ts): all off unless the host (or, for the sling, the map) turns them on */
  { key: 'sling', group: 'Flags and rules', label: 'Team sling', def: 0, min: 0, max: 2, step: 1, unit: 'pick', options: SLING_NAMES, tip: 'Touch a teammate and press the Sling key (C) to launch them away from you.' },
  { key: 'guard', group: 'Flags and rules', label: 'Bodyguards', def: 0, min: 0, max: 1, step: 1, unit: 'on', tip: 'Touch your flag carrier to guard them. The next tag on them pops you instead.' },
  { key: 'shuffle', group: 'Flags and rules', label: 'Shuffle storm', def: 0, min: 0, max: 1, step: 1, unit: 'on', tip: 'Every minute, after a warning, every ball trades places with a teammate.' },
  /* spare balls (shared/spares.ts): balls on each team nobody drives, that anyone on the team can take over */
  /* abilities (shared/abilities.ts): every ball gets one or two, in any mode; the map's own unless the host picks */
  { key: 'abilities', group: 'Abilities', label: 'Abilities', def: 0, min: 0, max: AB_RULE_NAMES.length - 1, step: 1, unit: 'pick', options: AB_RULE_NAMES, tip: 'Grapple and arrows on Space, Heavy on Shift. Thrusters: left and right fire each side.' },
  { key: 'abRope', group: 'Abilities', label: 'Rope length', def: 1, min: 0, max: 2, step: 1, unit: 'pick', options: AB_ROPE_NAMES },
  { key: 'abReel', group: 'Abilities', label: 'Rope reel', def: 1, min: 0, max: 2, step: 1, unit: 'pick', options: AB_REEL_NAMES, tip: 'Up and down: shorten and let out the rope on gravity maps.' },
  { key: 'abFuel', group: 'Abilities', label: 'Thruster fuel', def: 0, min: 0, max: 2, step: 1, unit: 'pick', options: AB_FUEL_NAMES, tip: 'Limited runs out while you fire and refills on the ground.' },
  { key: 'abDeadly', group: 'Abilities', label: 'Deadly arrows', def: 0, min: 0, max: 2, step: 1, unit: 'pick', options: AB_MAP_NAMES, tip: 'An arrow hit pops the ball.', ...(ARROWS_TILT_LIVE ? { hidden: true } : {}) },
  /* arrow effects (shared/arrowAim.ts): hit points, one hit pops, or a hard push; and the hit points */
  { key: 'abArrowFx', group: 'Abilities', label: 'Arrow hits', def: 0, min: 0, max: ARROW_FX_RULE_NAMES.length - 1, step: 1, unit: 'pick', options: ARROW_FX_RULE_NAMES, tip: 'Hit points: each hit takes one, a full draw two. Knockback: no damage, a hard push.', ...(ARROWS_TILT_LIVE ? {} : { hidden: true }) },
  { key: 'abHp', group: 'Abilities', label: 'Arrow hit points', def: 0, min: 0, max: ARROW_HP_RULE_NAMES.length - 1, step: 1, unit: 'pick', options: ARROW_HP_RULE_NAMES, tip: 'Hits to pop when arrows use hit points.', ...(ARROWS_TILT_LIVE ? {} : { hidden: true }) },
  { key: 'spares', group: 'Flags and rules', label: 'Spare balls', def: 0, min: 0, max: 8, step: 1, unit: 'pick', options: SPARE_NAMES, tip: 'Balls nobody drives. Press Z to take one over.' },
  /* the 2D minimap (shared/minimap.ts): the map's own (on in Race and Reach the goal), or forced on or off; players can
     still hide it in Settings. Competitive modes show only the balls in your view. */
  { key: 'minimap', group: 'Flags and rules', label: 'Minimap', def: 0, min: 0, max: 2, step: 1, unit: 'pick', options: ['Map default', 'On', 'Off'], tip: 'A small map in the corner. Players can still hide it.', ...(minimap2dLive() ? {} : { hidden: true }) },
  /* chat bubbles (shared/chatBubbles.ts): the map's own (on in Hangout), or forced on or off */
  { key: 'chatBubbles', group: 'Flags and rules', label: 'Chat bubbles', def: 0, min: 0, max: 2, step: 1, unit: 'pick', options: ['Map default', 'On', 'Off'], tip: 'Chat lines show over the ball that said them.' },
  /* flag indicators (shared/flagMarks.ts): the edge arrows toward flags and carriers, and their marks on the minimaps;
     off unless the host turns them on */
  { key: 'flagMarks', group: 'Flags and rules', label: 'Flag indicators', def: 0, min: 0, max: 1, step: 1, unit: 'on', tip: 'Arrows to flags and carriers out of view, and flags on the minimap.', ...(FLAG_MARKS_LIVE ? {} : { hidden: true }) },
  /* game event messages (client/lib/visualToggles.ts eventMsgsOn): the toasts of what others did, off by default for
     players; on here, they show to everyone who hasn't picked Off themselves */
  { key: 'eventMsgs', group: 'Flags and rules', label: 'Game event messages', def: 0, min: 0, max: 1, step: 1, unit: 'on', tip: 'Grabs, caps and returns as messages, for everyone who hasn’t turned them off themselves.' },
  /* Respawn timers (client/game/respawnTimers.ts): players who turn them on see the seconds on used pieces; Off hides
     them for everyone in the game, spectators too */
  { key: 'respawnTimers', group: 'Flags and rules', label: 'Respawn timers', def: 0, min: 0, max: 1, step: 1, unit: 'pick', options: ['Allowed', 'Off for everyone'], tip: 'Seconds on used powerups, boosts and bombs, for players who turn them on.' },
];
export const RULE_BY_KEY = Object.fromEntries(RULE_DEFS.map((d) => [d.key, d])) as Record<RuleKey, RuleDef>;

/* Whatever came in, as clean rules: known keys only, clamped to their range, snapped to their step, and only the
   ones that differ from the default. Never trust the sender. */
export function cleanRules(input: unknown): Rules {
  const out: Rules = {};
  if (!input || typeof input !== 'object') return out;
  const src = input as Record<string, unknown>;
  for (const d of RULE_DEFS) {
    if (d.key === 'gravRace') continue;
    const raw = src[d.key];
    let v = typeof raw === 'boolean' ? (raw ? 1 : 0) : typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
    if (!Number.isFinite(v)) continue;
    if (d.unit === 'on') v = v ? 1 : 0;
    else {
      v = Math.max(d.min, Math.min(d.max, v));
      v = Math.min(d.max, Math.round((d.min + Math.round((v - d.min) / d.step) * d.step) * 1000) / 1000);
    }
    if (v !== d.def) out[d.key] = v;
  }
  return out;
}

export const ruleValue = (r: Rules | undefined, k: RuleKey) => r?.[k] ?? RULE_BY_KEY[k].def;
export const ruleOn = (r: Rules | undefined, k: RuleKey) => ruleValue(r, k) !== 0;
export const hasCustomRules = (r: Rules | undefined) => !!r && Object.keys(r).length > 0;

const PHYS_KEYS: readonly RuleKey[] = ['accel', 'topSpeed', 'bounce', 'boostPower', 'superBoost'];

/* the set a room plays: Classic unless the host picked TagBalls */
export const physicsName = (r: Rules | undefined) => PHYSICS_NAMES[ruleValue(r, 'physics') ? 1 : 0];
const physicsBase = (r: Rules | undefined) => (ruleValue(r, 'physics') ? PHYS : PHYS_CLASSIC);
const TIMING_KEYS: readonly RuleKey[] = ['boostRespawn', 'bombRespawn', 'puLength', 'puRespawn', 'puFirst', 'respawn'];

/* The physics for these rules: the chosen set (Classic by default), scaled by the sliders. With no sliders moved it is
   the set itself, so a game runs the very same numbers. Acceleration and top speed scale every kind of movement (normal, Juke Juice, speed tiles, gravity);
   bounciness scales how much speed balls keep off walls and each other (rubber walls stay as they are). */
export function physFor(r: Rules | undefined): Phys {
  const P = physicsBase(r);
  if (!r || !PHYS_KEYS.some((k) => k in r)) return P;
  const a = ruleValue(r, 'accel') / 100, s = ruleValue(r, 'topSpeed') / 100, b = ruleValue(r, 'bounce') / 100, bp = ruleValue(r, 'boostPower') / 100;
  return {
    ...P,
    accel: P.accel * a,
    gripAccel: P.gripAccel * a,
    speedTileAccel: P.speedTileAccel * a,
    gripSpeedTileAccel: P.gripSpeedTileAccel * a,
    gravityAccel: P.gravityAccel * a,
    maxSpeed: P.maxSpeed * s,
    gripMaxSpeed: P.gripMaxSpeed * s,
    speedTileMax: P.speedTileMax * s,
    gravityMaxSpeed: P.gravityMaxSpeed * s,
    wallRestitution: Math.min(1, P.wallRestitution * b),
    ballRestitution: Math.min(1, P.ballRestitution * b),
    boostImpulse: P.boostImpulse * bp,
    boostTo: P.boostTo * bp,
    superBoost: ruleValue(r, 'superBoost') ? P.superBoost : 0,
  };
}

/* The timers for these rules; TIMING itself when none change. */
export function timingFor(r: Rules | undefined): Timing {
  if (!r || !TIMING_KEYS.some((k) => k in r)) return TIMING;
  const t = (k: RuleKey) => Math.round(ruleValue(r, k) * TICK_RATE);
  return {
    ...TIMING,
    boostCooldown: t('boostRespawn'),
    bombCooldown: t('bombRespawn'),
    powerupDuration: t('puLength'),
    powerupRespawn: t('puRespawn'),
    powerupFirstSpawn: t('puFirst'),
    respawnTicks: t('respawn'),
  };
}

/* a value as the settings show it */
export function ruleText(d: RuleDef, v: number) {
  if (d.unit === 'on') return v ? 'On' : 'Off';
  if (d.unit === 'pick') return d.options?.[v] ?? String(v);
  if (d.unit === '%') return `${v}%`;
  return `${v} s`;
}

export const CUSTOM_ONLY_POWERUPS: readonly PowerupKind[] = ['grapple', 'sitter'];
/* gravity: whether the map has gravity (the gravity powerups, constants.ts GRAVITY_POWERUPS, only on one with it; missing:
   every kind, for lists that don't know the map) */
/* mapPowerups: the map's own pool (MapDef.powerups, shared/mapPowerups.ts; missing: the default, and the lines below
   as before). With one, public games give it less the custom-only kinds; custom games start from it and the host's
   rules add or take out (shared/mapPowerups.ts says how). */
export function powerupsFor(r: Rules | undefined, gravity?: boolean, mapPowerups?: readonly string[]): PowerupKind[] {
  const mode = ruleValue(r, 'extraPu');
  const extras = mode === 1 || (mode === 0 && physicsName(r) === 'TagBalls');
  const optIn = OPT_IN_POWERUPS.filter((k) => ruleOn(r, `pu_${k}`));
  const pool = MAP_PU_ON ? cleanMapPowerups(mapPowerups) : undefined;
  if (pool) {
    const fits = (k: PowerupKind) => gravity !== false || !GRAVITY_POWERUPS.includes(k);
    const out = new Set<PowerupKind>();
    if (r === undefined) for (const k of pool) if (fits(k) && !CUSTOM_ONLY_POWERUPS.includes(k) && !OPT_IN_POWERUPS.includes(k)) out.add(k);
    if (r !== undefined) {
      /* the map's pool stands in for the game's default; only what the host changed applies on top: a switch turned off
         takes its kind out, one turned on (the default-off ones, Swap) adds it, and extras off ("Never", or "With TagBalls
         physics" on Classic) takes the pool's extras out (its gravity ones stay, as without a pool) */
      const set = (k: PowerupKind) => r[`pu_${k}` as RuleKey];
      const extra = (k: PowerupKind) => EXTRA_POWERUPS.includes(k) && !GRAVITY_POWERUPS.includes(k);
      for (const k of pool) if (fits(k) && set(k) !== 0 && (extras || !extra(k))) out.add(k);
      /* (Rocket and Spin dash only from the pool: MAP_ONLY_POWERUPS) */
      for (const k of POWERUPS) if (set(k) === 1 && fits(k) && (extras || !extra(k)) && !MAP_ONLY_POWERUPS.includes(k)) out.add(k);
    }
    const list = POWERUPS.filter((k) => out.has(k));
    if (list.length) return list;
    /* (nothing left, say Grapple alone in a public game: the default) */
    return powerupsFor(r, gravity);
  }
  /* (gravity maps keep their own powerups, Triple Jump and the rest, with the three) */
  if (!extras) return [...CLASSIC_POWERUPS, ...(gravity ? GRAVITY_POWERUPS.filter((k) => ruleOn(r, `pu_${k}`)) : []), ...optIn];
  return [...CLASSIC_POWERUPS, ...EXTRA_POWERUPS.filter((k) => ruleOn(r, `pu_${k}`) && (r !== undefined || !CUSTOM_ONLY_POWERUPS.includes(k)) && (gravity !== false || !GRAVITY_POWERUPS.includes(k))), ...optIn];
}

/* how long a powerup lasts, in ticks, in a game with these timers */
export const powerupTicks = (kind: PowerupKind, t: Timing) => Math.round(t.powerupDuration * (POWER.length[kind] ?? 1));
