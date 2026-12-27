/* "This game's rules": what plays differently from a normal game, in plain words, most important first. One list from
 the map's own settings (MapDef: jump, gravity, powerups, abilities, collisions...) and, in custom games, the host's
 rules and settings (RoomSettings.rules, time, caps), each marked with where it came from. A normal game lists nothing.
 The score bar's card, the Tab line, the start toast, the lobby and the map page all read it (ui/gameRules.tsx).

 It asks the same helpers the game does (hopOn, collideMode, abilityCfg, powerupsFor...), so the list can't drift from
 what the room plays. The source: an item the map alone would give (the map's fields plus its own custom-game settings,
 MapDef.game, which a private room takes when it moves to the map) is the map's; anything else is the host's. */
import { POWERUP_INFO, type PowerupKind } from './constants';
import type { MapDef } from './map';
import { RULE_BY_KEY, RULE_DEFS, SHAPE_RULE_NAMES, physicsName, powerupsFor, ruleText, ruleValue, type RuleKey, type Rules } from './rules';
import { GAME_DEFAULTS, mapGameSettings, winFor } from './mapGame';
import { hopOn } from './simData/air';
import { boostOn } from './boost';
import { boxyOn } from './boxy';
import { wallJumpOn } from './wallJump';
import { collideMode, ffaOn, stompMode, taggingOn } from './ballRules';
import { puMysteryOn } from './puMystery';
import { AB_NAME, abilityCfg } from './abilitySets';
import { ARROW_HP } from './arrowAim';
import { tetherMode } from './tether';
import { slingOn } from './teamMech';
import { holdWinOf } from './holdWin';
import { minimap2dLive } from './minimapLive';
import { minimapByMode } from './minimap';
import { chatBubblesByMode, chatBubblesOn } from './chatBubbles';
import { MAP_SCRIPTS_ON } from './mapScriptsLive';
import { flagMarksLive } from './flagMarksLive';

type RuleFrom = 'map' | 'host';
export interface GameRule {
  /* stable per kind of rule ('jump', 'pu', 'respawn'...) */
  id: string;
  /* sentence case, a few words: "Jump on", "Respawn 1 s" */
  text: string;
  /* a line saying what it does, when the words alone don't */
  tip?: string;
  /* custom games only: the map's own setting, or the host's pick */
  from?: RuleFrom;
}

/* the custom-game settings the list reads (RoomSettings; private games only) */
interface GameRulesSettings {
  rules?: Rules;
  timeLimitMin?: number;
  capLimit?: number;
  mercy?: number;
  flagReset?: number;
  gravityStyle?: 'new' | 'classic';
  sandbox?: boolean;
}

type GameRulesMap = Pick<MapDef, 'mode'> & Partial<MapDef>;

interface GameRulesWho {
  def: GameRulesMap | null | undefined;
  /* a custom game (public games have no host rules and read only the map) */
  isPrivate: boolean;
  /* custom games: the room's settings */
  settings?: GameRulesSettings;
}

const MINUS = '−';
const pct = (v: number) => `${v > 100 ? '+' : MINUS}${Math.abs(v - 100)}%`;
const secs = (v: number) => `${v} s`;
const puName = (k: PowerupKind) => POWERUP_INFO[k]?.name ?? k;
const tipOf = (k: RuleKey) => RULE_BY_KEY[k]?.tip;
/* modes where caps decide the game (time, caps, mercy and overtime mean something) */
const CAP_MODES = new Set(['ctf', 'nf', 'egg', 'rally', 'disc']);

/* does the map have powerup orbs (tiles '%', any layer, or free powerup objects) */
const mapHasOrbs = (def: GameRulesMap | null | undefined) =>
  !!def && (!!def.tiles?.some((r) => r.includes('%')) || !!def.layers?.some((L) => L?.tiles?.some((r) => typeof r === 'string' && r.includes('%'))) || !!def.objects?.some((o) => o.kind === 'powerup'));
/* item pads with an item (shared/items.ts itemPadsOf, without its physics imports) */
const mapHasItemPads = (def: GameRulesMap | null | undefined) => !!def?.objects?.some((o) => o.kind === 'item' && typeof o.params?.it === 'string');

/* The list for one set of settings, no sources yet. rules undefined: a public game. */
function listFor(def: GameRulesMap | null | undefined, isPrivate: boolean, s: GameRulesSettings | undefined): GameRule[] {
  if (!def) return [];
  const out: GameRule[] = [];
  const add = (id: string, text: string, tip?: string) => out.push(tip ? { id, text, tip } : { id, text });
  const rules: Rules | undefined = isPrivate ? s?.rules ?? {} : undefined;
  const v = (k: RuleKey) => ruleValue(rules, k);
  const changed = (k: RuleKey) => rules?.[k] !== undefined && rules[k] !== RULE_BY_KEY[k].def;
  const gravity = !!def.gravity;
  const mini = def.mode === 'mini';

  /* ---- how you move ---- */
  if (gravity) add('gravity', 'Gravity (side view)');
  if (boxyOn(rules, def as MapDef)) add('boxy', 'Box movement', 'A small box that never rolls. Jumps off walls.');
  else if (gravity && def.gravityStyle === 'nimble') add('nimble', 'Platformer movement', 'Quick starts and stops, high jumps.');
  else if (gravity && isPrivate && s?.gravityStyle === 'new') add('airjump', 'No air jump');
  /* (wall jump is on by default on gravity maps, shared/wallJump.ts: said only when it's off where it could be on) */
  if (gravity && !mini && !def.shell && !wallJumpOn(rules, def as MapDef)) add('wallJump', 'No wall jump');

  /* the mode's own settings (race laps, rounds to win...), only those for this map's mode */
  for (const d of RULE_DEFS) {
    if (d.group !== 'Mode' || d.hidden || !changed(d.key) || d.mode !== def.mode || (d.mini && d.mini !== def.mini)) continue;
    const x = v(d.key);
    const t = d.key === 'raceLaps' ? ruleText(d, x)
      : d.key === 'raceStyle' ? ruleText(d, x)
      : d.key === 'trailWins' || d.key === 'knockWins' ? `First to ${x} rounds`
      : (d.key === 'teams' || d.key === 'miniTeams') ? `${x} teams`
      : d.key === 'knockTeams' ? (x ? `Teams: ${ruleText(d, x)}` : 'Everyone for themselves')
      : d.key === 'spleefRegrow' ? (x ? `Floor grows back after ${x} s` : 'Floor never grows back')
      : d.unit === 'on' ? (x ? d.label : `${d.label} off`)
      : d.unit === 's' ? `${d.label} ${secs(x)}`
      : `${d.label}: ${ruleText(d, x)}`;
    add(`mode:${d.key}`, t, d.tip);
  }

  /* ---- who touches whom ---- */
  const c = collideMode(rules, def as MapDef);
  if (c === 'off') add('collide', 'No ball collisions', 'Balls pass through each other.');
  else if (c === 'team') add('collide', 'Teammates pass through');
  else if (c === 'enemy') add('collide', 'Enemies pass through');
  if (!taggingOn(rules, def)) add('tagging', 'No tagging', 'Touching an enemy pops nobody.');
  else if (isPrivate && ffaOn(rules)) add('ffa', 'Free for all', tipOf('ffa'));
  /* (Stomp, server-rs stomp.rs: custom games on gravity maps) */
  const stomp = isPrivate && gravity ? stompMode(rules, def as MapDef) : 'off';
  if (stomp === 'pop') add('stomp', 'Stomp', 'Land on an enemy to pop them.');
  else if (stomp === 'bounce') add('stomp', 'Stomp: bounce only', 'Land on an enemy to stun them.');

  /* ---- keys that do something new ---- */
  if (hopOn(rules, def, gravity)) add('jump', 'Jump on', 'Space hops over balls, spikes and holes.');
  if (hopOn(rules, def, gravity) && changed('doubleJump') && !v('doubleJump')) add('doubleJump', 'No double jump', 'One jump only, none in the air.');
  if (hopOn(rules, def, gravity) && changed('jumpHeight')) add('jumpHeight', `Jump height ${v('jumpHeight')}%`, 'How high Space hops.');
  if (boostOn(rules, def, gravity)) add('boost', 'Boost on', 'Hold Shift to speed up. Pads fill the meter.');
  const knock = def.mode === 'knock' || (mini && def.mini === 'knockout');
  const knockOwn = knock && (!isPrivate || v('abilities') === 0) && !def.abilities?.set;
  const ab = knockOwn ? null : abilityCfg(rules, def as MapDef, isPrivate, isPrivate && ffaOn(rules));
  if (ab) {
    const arrows = ab.kinds.includes('arrows');
    const extra = !arrows ? '' : ab.arrowFx === 'damage' ? ` (${Math.round(ab.hp ?? ARROW_HP.hp)} hit points)` : ab.deadly ? ' (one hit pops)' : '';
    add('abilities', `Abilities: ${ab.kinds.map((k) => AB_NAME[k]).join(', ')}${extra}`, tipOf('abilities'));
    if (ab.kinds.includes('grapple') && v('abRope') !== 1) add('abRope', `Rope ${v('abRope') ? 'long' : 'short'}`);
    if (ab.kinds.includes('grapple') && v('abReel') !== 1) add('abReel', v('abReel') ? 'Rope pulls in' : 'No rope reel');
    if (ab.kinds.includes('thrusters') && ab.fuel) add('abFuel', 'Thruster fuel', tipOf('abFuel'));
    else if (ab.kinds.includes('thrusters') && v('abFuel') === 1) add('abFuel', 'Infinite thruster fuel', 'Thrusters fire for as long as you like.');
  }

  /* ---- physics ---- */
  if (isPrivate && physicsName(rules) === 'TagBalls') add('physics', 'TagBalls physics', 'Our own tuning of movement and boosts.');
  const phys = (['accel', 'topSpeed', 'bounce', 'boostPower'] as const).filter((k) => changed(k));
  if (phys.length) {
    const name: Record<(typeof phys)[number], string> = { accel: 'acceleration', topSpeed: 'top speed', bounce: 'bounciness', boostPower: 'boost power' };
    add('phys', `Custom physics: ${phys.map((k) => `${name[k]} ${pct(v(k))}`).join(', ')}`);
  }
  const shape = v('shape');
  if (isPrivate && shape > 0 && !mini && !def.shell && !boxyOn(rules, def as MapDef)) add('shape', `${SHAPE_RULE_NAMES[shape] ?? 'Odd'} balls`, 'Everyone plays this shape. It tumbles off walls and balls.');
  if (changed('airTags') && !v('airTags')) add('airTags', 'No air tags', 'Balls in the air pass through each other.');
  if (changed('superBoost') && !v('superBoost')) add('superBoost', 'No super boosts');

  /* ---- powerups ---- */
  if (mapHasOrbs(def)) {
    const normal = powerupsFor(isPrivate ? {} : undefined, gravity);
    const now = powerupsFor(rules, gravity, def.powerups);
    if (now.join() !== normal.join()) {
      if (now.length <= 6 || now.length < normal.length / 2) add('pu', `Powerups: ${now.map(puName).join(', ')}`);
      else {
        const more = now.filter((k) => !normal.includes(k)), less = normal.filter((k) => !now.includes(k));
        if (more.length) add('pu+', `Powerups added: ${more.map(puName).join(', ')}`);
        if (less.length) add('pu-', `Powerups off: ${less.map(puName).join(', ')}`);
      }
    }
    const mystery = isPrivate && puMysteryOn(rules, def);
    if (mystery) add('puMystery', 'Mystery powerups', 'Every orb is a ? until someone grabs it.');
    /* Powerup pickup (shared/puEnterLive.ts): Over it, the old way, only when the host picks it */
    if (isPrivate && changed('puPickup')) add('puPickup', 'Powerup pickup: over it', 'Any ball on an orb takes it, even as it appears.');
    if (def.puReroll === true && !mystery) add('puReroll', 'Unclaimed powerups change', 'An orb nobody takes turns into another powerup.');
    if (def.puRotate && Object.keys(def.puRotate).length) add('puRotate', 'Rotating powerups', 'Some orbs change powerup every few seconds.');
    if (changed('puLength')) add('puLength', `Powerups last ${secs(v('puLength'))}`);
    if (changed('puRespawn')) add('puRespawn', `Powerup respawn ${secs(v('puRespawn'))}`);
    if (changed('puFirst')) add('puFirst', `First powerups at ${secs(v('puFirst'))}`);
  }
  if (mapHasItemPads(def) && v('items')) add('items', 'Item pads', 'Roll over a pad for an item. The Item key (H) uses it.');

  /* ---- how you win ---- */
  const caps = CAP_MODES.has(def.mode) && !mini;
  const hw = holdWinOf(rules, def);
  if (hw !== 'off') add('holdWin', hw === 'half' ? 'Win by hold time, or over half' : 'Win by hold time', tipOf('holdWin'));
  if (isPrivate && s && !s.sandbox && caps) {
    /* (against the map's mode's own: Eggball's first to 10 with no mercy, mapGame.ts winFor) */
    const win = winFor(def);
    if ((s.capLimit ?? 0) !== win.capLimit) add('capLimit', (s.capLimit ?? 0) > 0 ? `Cap limit ${s.capLimit}` : 'No cap limit');
    if (s.timeLimitMin !== undefined && s.timeLimitMin !== GAME_DEFAULTS.timeLimitMin) add('time', `Time limit ${s.timeLimitMin} min`);
    if (s.mercy !== undefined && s.mercy !== win.mercy) add('mercy', s.mercy ? `Mercy at ${s.mercy} caps ahead` : 'No mercy rule');
  }
  if (caps && changed('overtime') && !v('overtime')) add('overtime', 'Overtime off', 'A tie at the buzzer ends the game.');
  if (caps && changed('clutch') && !v('clutch')) add('clutch', 'Clutch time off', 'The game ends at the buzzer even while the team behind has the flag.');
  const lives = v('lives');
  if (isPrivate && lives > 0) add('lives', lives === 1 ? '1 life' : `${lives} lives`, tipOf('lives'));

  /* ---- teams ---- */
  const tm = tetherMode(rules, def);
  if (tm !== 'off') add('tether', tm === 'locked' ? 'Locked tethers' : 'Tethers', tm === 'locked' ? 'Teammates are roped in pairs.' : 'The Tether key ropes you to a teammate.');
  if (slingOn(rules, def)) add('sling', 'Team sling', tipOf('sling'));
  if (isPrivate && v('guard')) add('guard', 'Bodyguards', tipOf('guard'));
  if (isPrivate && v('shuffle')) add('shuffle', 'Shuffle storm', tipOf('shuffle'));
  const spares = v('spares');
  if (isPrivate && spares > 0) add('spares', `${spares} spare ${spares === 1 ? 'ball' : 'balls'} a team`, tipOf('spares'));

  /* ---- respawns and timers ---- */
  if (changed('respawn')) add('respawn', `Respawn ${secs(v('respawn'))}`);
  if (changed('otRespawn') && !v('otRespawn') && caps) add('otRespawn', 'No longer respawns in overtime');
  if (isPrivate && v('spawnPick')) add('spawnPick', 'Choose your spawn', tipOf('spawnPick'));
  if (isPrivate && v('selfPop')) add('selfPop', 'Pop yourself', tipOf('selfPop'));
  if (changed('kiss') && !v('kiss')) add('kiss', 'Carriers don’t pop on touch');
  if (changed('otJuke') && !v('otJuke') && caps) add('otJuke', 'No Juke Juice in overtime');
  if (changed('boostRespawn')) add('boostRespawn', `Boost respawn ${secs(v('boostRespawn'))}`);
  if (changed('bombRespawn')) add('bombRespawn', `Bomb respawn ${secs(v('bombRespawn'))}`);
  if (isPrivate && s && def.mode === 'nf' && s.flagReset !== undefined && s.flagReset !== GAME_DEFAULTS.flagReset) add('flagReset', `Flag reset ${secs(s.flagReset)}`);

  /* ---- the map's own extras ---- */
  /* (neutral flag maps go either way; every Eggball map scores in its own zone, so that's Eggball's normal) */
  if (def.scoreIn === 'own' && def.mode === 'nf') add('scoreIn', 'Score in your own end zone');
  if (gravity && def.checkpoints === 'team') add('checkpoints', 'Team checkpoints', 'One player’s checkpoint counts for the whole team.');
  if (MAP_SCRIPTS_ON && typeof def.script === 'string' && def.script.trim()) add('script', 'Scripted map', 'The map runs its own program. Things can change mid-game.');
  if (minimap2dLive()) {
    const byMode = minimapByMode(def as MapDef);
    const r = v('minimap');
    const on = r === 1 ? true : r === 2 ? false : typeof def.minimap === 'boolean' ? def.minimap : byMode;
    if (on !== byMode) add('minimap', on ? 'Minimap on' : 'Minimap off');
  }
  /* chat bubbles (shared/chatBubbles.ts): only when they differ from the mode's own */
  { const on = chatBubblesOn(rules, def as MapDef); if (on !== chatBubblesByMode(def)) add('chatBubbles', on ? 'Chat bubbles on' : 'Chat bubbles off', on ? 'Chat lines show over the ball that said them.' : undefined); }
  /* flag indicators (shared/flagMarks.ts): off in a normal game, so only when the host turns them on */
  if (flagMarksLive() && changed('flagMarks') && v('flagMarks')) add('flagMarks', 'Flag indicators', 'Arrows to flags and carriers out of view, and flags on the minimap.');
  if (changed('eventMsgs') && v('eventMsgs')) add('eventMsgs', 'Game event messages', 'Grabs, caps and returns as messages, for everyone who hasn’t turned them off themselves.');
  /* Respawn timers (client/game/respawnTimers.ts): allowed by default, so only when the host turns them off */
  if (changed('respawnTimers') && v('respawnTimers')) add('respawnTimers', 'Respawn timers off', 'No one sees the seconds on used powerups, boosts and bombs.');
  return out;
}

/* What's different in this game, most important first; empty for a normal game. Custom games mark each item 'map'
   (the map alone gives it) or 'host'. */
export function gameRules(who: GameRulesWho): GameRule[] {
  const { def, isPrivate } = who;
  const list = listFor(def, isPrivate, isPrivate ? who.settings ?? {} : undefined);
  if (!isPrivate || !list.length) return list;
  /* what the map alone would give: its fields plus its own custom-game settings */
  const mg = mapGameSettings(def?.game, def);
  const mapOnly = new Set(listFor(def, true, { ...mg, sandbox: who.settings?.sandbox }).map((x) => `${x.id}\n${x.text}`));
  return list.map((x) => ({ ...x, from: mapOnly.has(`${x.id}\n${x.text}`) ? 'map' : 'host' }));
}

/* the ones worth a toast or the Tab line: everything but what the screen already shows (a side view is plain to see) */
export const briefRules = (list: readonly GameRule[]) => list.filter((x) => x.id !== 'gravity');

/* "This map" when the map gives all of them, else "This game" */
export const rulesHeading = (list: readonly GameRule[]) => (list.some((x) => x.from === 'host') ? 'This game' : 'This map');

/* "Jump on, Mystery powerups, 2 more": the first few, and how many are left */
export function rulesLine(list: readonly GameRule[], max = 3, sep = ', ') {
  const shown = list.slice(0, max).map((x) => x.text);
  const left = list.length - shown.length;
  return { text: shown.join(sep), more: left > 0 ? left : 0 };
}
