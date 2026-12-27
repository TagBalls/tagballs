import { mirrorHalf, type MapDef, type MapMode } from '../map';
import { DEFAULT_TEAM_SIZE } from '../constants';
import { customOnlyMap, isMiniGameMap } from '../ballRules';
import { DESIGNED } from './designs';
import { EGG_MAPS } from './eggball';
import { MODE_MAPS } from './modes';
import { KNOCK_MAPS, KNOCK_ROTATION } from './knock';
import { KNOCK_LIVE } from '../knockLive';
import { JUMP_LAB } from './jumpLab';
import { GOAL_MAPS } from './goalMaps';
import { COURSE_MAPS, COURSE_PACK, isRetiredCourse } from './courses';
import { GOAL_ON } from '../goalLive';
import { TERRAIN_MAPS } from './terrainMaps';
import { MINI_BY_ID, MINI_MAPS, partyPool } from '../minis';
import { OFM_BUILTIN } from './ofm';
import { EGG6_BUILTIN } from './eggball6';
import { SCRIPT_MAPS, SCRIPT_MAP_IDS } from './scripted';
import { Half } from './builder';
import { isRemovedBuiltin, removedBuiltinIds, setRemovedIds } from '../removedMaps';
import IMPORTED from './imported.json';
import PRUNED from './pruned.json';
import { QUEUES, isQueue, lineOf, queueOf, type Queue } from './queues';
import { CAPTURE_LIVE } from '../captureLive';
import { onOverrides } from '../mapOverridesPending';
import { lazyList, lazyRecord } from './lazy';

type P = [number, number];

interface HalfSpec {
  id: string;
  name: string;
  mode: MapMode;
  description: string;
  rotate: boolean;
  overlap?: boolean;
  gravity?: number;
  half: string[];
  links?: { button: P; targets: P[] }[];
  /* portal pairs inside the half; each is copied to the other half too */
  portals?: [P, P][];
  /* a portal that pairs with its own mirror image on the other half */
  crossPortals?: P[];
}

function build(spec: HalfSpec): MapDef {
  /* Round every corner the same way the designed maps do, so balls glide instead of snagging. */
  const half = Half.fromRows(spec.half).smooth({ convex: true, concave: true }).rows();
  const { tiles, map } = mirrorHalf(half, { rotate: spec.rotate, overlap: spec.overlap });
  const links = (spec.links ?? []).flatMap((l) => [l, { button: map(l.button), targets: l.targets.map(map) }]);
  const portals: [P, P][] = [
    ...(spec.portals ?? []).flatMap(([a, b]) => [[a, b], [map(a), map(b)]] as [P, P][]),
    ...(spec.crossPortals ?? []).map((p) => [p, map(p)] as [P, P]),
  ];
  return {
    id: spec.id,
    name: spec.name,
    author: 'TagBalls',
    mode: spec.mode,
    gravity: spec.gravity,
    description: spec.description,
    tiles,
    links,
    portals,
  };
}

/* Every built-in map, made on first use (lazy.ts): the same code in the same order as when this ran at load, once */
const makeBuiltins = (): MapDef[] => {
  const all: MapDef[] = [
  build({
    id: 'harbor',
    name: 'Harbor',
    mode: 'ctf',
    rotate: true,
    description: 'A clean first map. Wide lanes, two boosts per side, a spike field in the middle.',
    half: [
      '########################',
      '##.......#####..........',
      '#....o...#####..........',
      '#.........*.............',
      '#..r..........###.......',
      '#........3#1..###....%..',
      '###.......#...###.......',
      '#.....r...#.............',
      '#.........#..*......*...',
      '#....3#.................',
      '#..R.##.......o.........',
      '#....9#.................',
      '#.........#..*......*...',
      '#.....r...#.............',
      '###.......#.....##......',
      '#........9#7....##......',
      '#..r............##....o.',
      '#.........*.............',
      '#....o...#####..........',
      '##.......#####..........',
      '########################',
    ],
  }),
  build({
    id: 'foundry',
    name: 'Foundry',
    mode: 'ctf',
    rotate: false,
    description: 'Each flag sits behind a team gate. Hold the button outside to open it for your carrier.',
    half: [
      '######################',
      '#..........#..........',
      '#..r....o..#....%.....',
      '#..........#..........',
      '#...r..............*..',
      '#.......@.............',
      '#...######.....x......',
      '#...#....#....###.....',
      '#...#....h....###..*..',
      '#.m.#.R..h............',
      '#...#....h....###.....',
      '#...#....#....###.....',
      '#...##..##............',
      '#.......@.......@.....',
      '#..r..................',
      '#.........#....*......',
      '#..r..o...#.......%...',
      '#.........#...........',
      '######################',
    ],
    links: [{ button: [15, 6], targets: [[9, 8], [9, 9], [9, 10]] }],
  }),
  build({
    id: 'twin-lakes',
    name: 'Twin Lakes',
    mode: 'ctf',
    rotate: true,
    description: 'Two spike lakes, a speed ring around each flag, and portals that cut across the middle.',
    half: [
      '##########################',
      '#........#................',
      '#..r.....#.......****.....',
      '#...(((..#......******....',
      '#...(R(..o.......****.....',
      '#...(((.............%.....',
      '#..r.........###..........',
      '#.........p..###.....o....',
      '###.......................',
      '#.....###.......**........',
      '#.....###......****.......',
      '#..............****.......',
      '#..o............**........',
      '#.........#...............',
      '#..r......#......###......',
      '#.........#......###..p...',
      '#....3#####...............',
      '#.....................*...',
      '#....*.......o............',
      '#.........................',
      '##########################',
    ],
    portals: [[[10, 7], [22, 15]]],
  }),
  build({
    id: 'meridian',
    name: 'Meridian',
    mode: 'nf',
    rotate: false,
    overlap: true,
    description: 'Neutral flag. Grab the yellow flag in the middle and carry it into the other team’s end zone.',
    half: [
      '#######################',
      '#[[[[#.........#.......',
      '#[[[[#....o....#....*..',
      '#[[[[..........#.......',
      '#[[[[................%.',
      '#######..r.....###.....',
      '#.......r..*...........',
      '#..o......*....@.......',
      '#.....r....*...........',
      '###.......#.....***....',
      '#.........#............',
      '#.........#.........*.Y',
      '#.........#............',
      '###.......#.....***....',
      '#.....r....*...........',
      '#..o......*....@.......',
      '#.......r..*...........',
      '#######..r.....###.....',
      '#[[[[................%.',
      '#[[[[..........#.......',
      '#[[[[#....o....#....*..',
      '#[[[[#.........#.......',
      '#######################',
    ],
  }),
  build({
    id: 'pocket',
    name: 'Pocket',
    mode: 'ctf',
    rotate: true,
    description: 'Small and fast, for two or three a side, with a rubber block in the middle.',
    half: [
      '##############',
      '#......#......',
      '#.r....#...%..',
      '#.............',
      '#..R..*.......',
      '#.........==..',
      '#.r..o....==..',
      '#.............',
      '###...........',
      '#.......*.....',
      '#......#......',
      '#......#...o..',
      '#......#......',
      '##############',
    ],
  }),
  ];
  all.push(...DESIGNED);
  all.push(...EGG_MAPS);
  /* the new modes (shared/modes.ts): race, hangout, infection, light trails and frisbee maps */
  all.push(...MODE_MAPS);
  /* Knockout's (shared/knock.ts): always loadable by id; listed and in Quick Play only while KNOCK_LIVE */
  all.push(...KNOCK_MAPS);
  /* the Jump lab (shared/air.ts HOP), for Try new stuff */
  all.push(JUMP_LAB);
  /* Reach the goal's samples (shared/goal.ts), for custom games and Try new stuff */
  if (GOAL_ON) all.push(...GOAL_MAPS);
  /* the built-in gravity courses (shared/maps/courses.ts; Reach the goal, on your own): listed wherever Goal climb is
     (Maps, the Gravity games list, Records, Endless once tas.json has their time) and on Today; custom games only, like
     every goal map */
  if (GOAL_ON) all.push(...COURSE_MAPS);
  /* the terrain maps (shared/terrain.ts): Rink and Skate park, for custom games and Try new stuff */
  all.push(...TERRAIN_MAPS);
  /* the mini-games' maps (shared/minis) */
  all.push(...MINI_MAPS.filter((d) => !(d.mini && MINI_BY_ID[d.mini]?.hidden)));
  all.push(...OFM_BUILTIN);
  /* Eggball for 6 v 6, the ranked Eggball queue's (shared/maps/eggball6.ts) */
  all.push(...EGG6_BUILTIN);
  /* the scripted example maps (shared/maps/scripted.ts): listed for custom games, never in a rotation or vote */
  all.push(...SCRIPT_MAPS);
  all.push(...IMPORTED_MAPS);
  for (let i = all.length - 1; i >= 0; i--) if (PRUNED_IDS.has(all[i].id)) all.splice(i, 1);
  return all;
};
const IMPORTED_MAPS = IMPORTED as unknown as MapDef[];
const IMPORTED_IDS = new Set(IMPORTED_MAPS.map((m) => m.id));
export const isImported = (id: string) => IMPORTED_IDS.has(id);
const usesOwnFeatures = (def: MapDef) => (def.mode !== 'ctf' && def.mode !== 'nf') || !!def.goal || !!def.gravity || !!def.terrain || def.tiles.some((r) => /[iu=<>^v]/.test(r));
/* built-in maps an admin deleted for good (server/builtinRemoved.ts), dropped at a release by
   scripts/prune-deleted-maps.mjs: imported ones leave imported.json, our own are listed here until their code goes
   (makeBuiltins drops them) */
const PRUNED_IDS = new Set<string>(PRUNED as string[]);
export const BUILTIN_MAPS: MapDef[] = lazyList(makeBuiltins);
export const BUILTIN_PARTS: readonly (() => unknown)[] = [
  () => DESIGNED.length,
  () => EGG_MAPS.length,
  () => MODE_MAPS.length,
  () => KNOCK_MAPS.length,
  () => JUMP_LAB.id,
  () => GOAL_ON && GOAL_MAPS.length,
  () => GOAL_ON && COURSE_MAPS.length,
  () => TERRAIN_MAPS.length,
  () => MINI_MAPS.length,
  () => OFM_BUILTIN.length,
  () => EGG6_BUILTIN.length,
  () => SCRIPT_MAPS.length,
  () => BUILTIN_MAPS.length,
];

export const LISTED_MAPS: MapDef[] = lazyList(() => BUILTIN_MAPS.filter((m) => (isImported(m.id) || usesOwnFeatures(m) || SCRIPT_MAP_IDS.has(m.id)) && (KNOCK_LIVE || m.mode !== 'knock')));

export const BUILTIN_BY_ID: Record<string, MapDef> = lazyRecord(() => Object.fromEntries(BUILTIN_MAPS.map((m) => [m.id, m])));

const ORIGINALS = new Map<string, MapDef>();
const overridden = new Set<string>();
export const isOverridden = (id: string) => overridden.has(id);
export const originalOf = (id: string) => ORIGINALS.get(id) ?? BUILTIN_BY_ID[id];
export function setBuiltinOverrides(o: Record<string, MapDef>) {
  /* (nothing edited and nothing to put back: the maps stay unmade until something reads them) */
  if (!overridden.size && !Object.keys(o).length) return;
  for (const [id, target] of Object.entries(BUILTIN_BY_ID)) {
    if (!ORIGINALS.has(id)) ORIGINALS.set(id, { ...target });
    const orig = ORIGINALS.get(id)!;
    const edit = o[id];
    if (!edit && !overridden.has(id)) continue;
    /* keep the map's id, maker, source and painted floor; take everything else from the edit */
    const next: MapDef = edit ? { ...edit, id, author: orig.author, source: orig.source, floor: orig.floor } : orig;
    for (const k of Object.keys(target)) delete (target as unknown as Record<string, unknown>)[k];
    Object.assign(target, { ...next });
    if (edit) overridden.add(id);
    else overridden.delete(id);
  }
}
/* (the page's copy of the edits, held until this file loaded: shared/mapOverridesPending.ts) */
onOverrides(setBuiltinOverrides);
const LATER_DESIGNS = new Set(['saltpan', 'tinderbox', 'hopscotch', 'watershed', 'matchbox', 'nest', 'henhouse', 'sunny-side', 'gridiron']);
export const builtinAdded = (id: string) => Date.UTC(2026, 10, SCRIPT_MAP_IDS.has(id) ? 13 : isImported(id) || LATER_DESIGNS.has(id) ? 9 : 8, 12);
/* the built-in gravity courses, with their length and par (shared/maps/courses.ts) */
export { COURSE_PACK, isRetiredCourse, type CourseInfo } from './courses';

const ROTATION_NOW = ['fm-broken-ring', 'fm-carpet-run', 'fm-cellar-door', 'fm-far-corners', 'fm-fishhook', 'fm-low-moon', 'fm-merry-go-round', 'fm-middleman', 'fm-millstones', 'fm-pinwheel', 'fm-ringed-planet', 'fm-skipping-stone', 'fm-split-rail', 'fm-two-drops'];
export const PUBLIC_ROTATION = IMPORTED_MAPS.filter((m) => (m.mode === 'ctf' || m.mode === 'nf') && !m.gravity && ROTATION_NOW.includes(m.id)).map((m) => m.id);
/* Rally and gravity have no imported maps, so their queues keep the originals (a queue with none of its own plays none:
   never another mode's, poolOk) */
/* (Easy and Medium only: the hard set is for Play alone and private rooms, shared/maps/courses.ts HARD_COURSES) */
/* (retired courses left out: shared/maps/courses.ts RETIRED_COURSES) */
const packOf = (len: string) => COURSE_PACK.filter((c) => c.length === len && c.level <= 2 && !isRetiredCourse(c.def.id)).map((c) => c.def.id);
const GRAVITY_MAPS: string[] = lazyList(() => [...packOf('Short'), 'goal-climb', 'freefall', ...packOf('Medium'), ...packOf('Long')].filter((id) => !isRetiredCourse(id)));
const MODE_FALLBACK: Record<string, string[]> = { rally: ['pitch', 'pitch-small'], gravity: GRAVITY_MAPS, egg: ['nest', 'henhouse', 'sunny-side', 'gridiron'], knock: KNOCK_ROTATION };

/* Quick Play queues (shared/maps/queues.ts) */
export { QUEUES, PICK_QUEUES, QUEUE_LABEL, isQueue, lineLabel, lineOf, queueOf, type Queue } from './queues';

const DUEL_MAPS = ['tp-duel'];
const DUEL_SET = new Set(DUEL_MAPS);
const isDuelMap = (id: string) => DUEL_SET.has(id);
const OFM_MAPS = ['tp-open-field-masters'];
/* the 1 v 1 queues: one seat a side, no seat-filling bots, a leaver forfeits (shared/rated.ts) */
const isSoloQueue = (q: string | null | undefined) => q === 'duel' || q === 'ofm';
const EGG6_MAPS = ['stadium', 'barnyard'];
const EGG6_RULES = { teamSize: 6 };
/* Boostball's line: 3 v 3 (Skyvault's own size; the mini-game suits 1 v 1 to 4 v 4) on Skyvault, the round the mini-game's
   own 3 minutes (server/minis/base.ts). Public games never play Boost or mini-game maps (ballRules.ts customOnlyMap)
   but this line plays its own (queueOwnsMap). Unranked (shared/ranks.ts has no mini-game rating). */
const BOOST_MAPS = ['mini-boostball'];
const BOOST_RULES = { teamSize: 3 };
/* (any built-in Boostball arena, so an admin can add the Bowl to the line's rotation) */
export const queueOwnsMap = (q: string | null | undefined, id: string) => q === 'boost' && BUILTIN_BY_ID[id]?.mode === 'mini' && BUILTIN_BY_ID[id]?.mini === 'boostball';
export type PoolDef = Pick<MapDef, 'mode' | 'gravity' | 'holdWin' | 'collisions' | 'tagging' | 'objects' | 'abilities'> & { id?: string; mini?: string };
export function poolOk(q: Queue, id: string, def: PoolDef | null | undefined): boolean {
  if (!def) return false;
  if (q === 'boost') return queueOwnsMap(q, id);
  /* (the Mini-games line: any mini-game but Boostball, which has its own line; the room leaves out the ones with abilities) */
  if (q === 'mini') return def.mode === 'mini' && def.mini !== 'boostball';
  if (customOnlyMap(def)) return false;
  if (q === 'duel') return isDuelMap(id) && !!BUILTIN_BY_ID[id];
  const hold = !!def.holdWin;
  if (q === 'ofm') return BUILTIN_BY_ID[id] ? OFM_MAPS.includes(id) : hold && def.mode === 'nf' && !def.gravity;
  if (hold || isDuelMap(id)) return false;
  /* (a Hangout or a mini-game with gravity has its own line) */
  if (q === 'gravity' && (def.mode === 'hang' || def.mode === 'mini')) return false;
  return q === 'any' || queueOf(def as MapDef) === (q === 'egg6' ? 'egg' : q);
}
const MIX_LINES: readonly Queue[] = ['any', 'ctf', 'nf', 'egg', 'boost'];
export const isMixLine = (q: string | null | undefined) => (MIX_LINES as readonly string[]).includes(q ?? '');
/* the mode a public game of this map plays, as players pick it (Boostball's arena is a mini-game map: 'boost') */
const playModeOf = (def: Pick<MapDef, 'id' | 'mode' | 'gravity'> & { mini?: string }): string => (BOOST_MAPS.includes(def.id) || (def.mode === 'mini' && def.mini === 'boostball') ? 'boost' : queueOf(def as MapDef));
/* the line a public game of this map counts toward as a home mode (capture the flag as one line, shared/captureLive.ts: a one-flag map plays
   in capture the flag's rooms, 'ctf'); playModeOf keeps the map's own kind for the vote's cards and the records */
export const homeModeOf = (def: Pick<MapDef, 'id' | 'mode' | 'gravity'> & { mini?: string }): string => lineOf(playModeOf(def));
/* the saved rotations a line's rooms play (capture the flag: the 'ctf' and the 'nf' ones together, each its own default when it
   has none saved) */
export const lineKeys = (q: Queue): Queue[] => (CAPTURE_LIVE && q === 'ctf' ? ['ctf', 'nf'] : [q]);
/* may a Quick Play join for mode `want` start in a room of line `queue` with home mode `home`: these lines' rooms by
   home mode (Any: any of them but a Boostball room, which only those who pick Boostball join), the others by line */
/* (lines and home modes as capture the flag folds them: a room from before it, or on a box not updated yet, counts as capture the flag's) */
export function startsIn(queue: string, home: string | undefined, want: string) {
  const q = lineOf(queue), h = lineOf(home), w = lineOf(want);
  return isMixLine(w) && isMixLine(q) ? (w === 'any' ? h !== 'boost' : h === w) : q === w;
}
/* a map one of these rooms may play as a home map or an alternate: capture the flag, neutral flag or Eggball's own
   rotation (never Boostball's: a Boostball room's arena is its own line's, queueOwnsMap) */
export const mixMapOk = (id: string) => !isRemovedBuiltin(id) && !!BUILTIN_BY_ID[id] && (['ctf', 'nf', 'egg'] as Queue[]).some((q) => rotationFor(q).includes(id));
/* players a side in a queue's public rooms */
export const queueTeamSize = (q: string) => (isSoloQueue(q) ? 1 : q === 'egg6' || q === 'egg' ? EGG6_RULES.teamSize : q === 'boost' ? BOOST_RULES.teamSize : DEFAULT_TEAM_SIZE);
export function rotationFor(q: Queue) {
  if (q === 'duel') return unremoved(DUEL_MAPS.filter((id) => BUILTIN_BY_ID[id]));
  if (q === 'ofm') return unremoved(OFM_MAPS.filter((id) => BUILTIN_BY_ID[id]));
  if (q === 'egg6') return unremoved(EGG6_MAPS.filter((id) => BUILTIN_BY_ID[id]));
  if (q === 'boost') return unremoved(BOOST_MAPS.filter((id) => BUILTIN_BY_ID[id]));
  /* the mini-games line: every mini-game in the Party rotation, on its own map */
  if (q === 'mini') return partyPool().map((m) => m.map).filter((id) => BUILTIN_BY_ID[id]);
  /* (6 v 6 Eggball: the big fields first, then the other Eggball maps) */
  if (q === 'egg') {
    const rest = PUBLIC_ROTATION.filter((id) => queueOf(BUILTIN_BY_ID[id]) === 'egg');
    return unremoved([...new Set([...EGG6_MAPS, ...(rest.length ? rest : MODE_FALLBACK.egg ?? [])])].filter((id) => BUILTIN_BY_ID[id]));
  }
  const list = PUBLIC_ROTATION.filter((id) => !isRemovedBuiltin(id) && (q === 'any' || queueOf(BUILTIN_BY_ID[id]) === q));
  const out = list.length ? list : unremoved(MODE_FALLBACK[q] ?? []);
  /* never a mini-game map (shared/ballRules.ts: collisions or tagging off), even one an admin edit made so */
  return out.some((id) => isMiniGameMap(BUILTIN_BY_ID[id])) ? out.filter((id) => !isMiniGameMap(BUILTIN_BY_ID[id])) : out;
}

/* Built-in maps an admin archived or deleted (server/builtinRemoved.ts, shared/removedMaps.ts): out of every rotation
   and list, still loadable by id until a prune. A queue whose every map was removed keeps them rather than play nothing. */
export { isRemovedBuiltin, removedBuiltinIds };
export const setRemovedBuiltins = (ids: readonly string[]) => setRemovedIds(ids.filter((id) => typeof id === 'string'));
function unremoved(ids: string[]) {
  const kept = ids.filter((id) => !isRemovedBuiltin(id));
  return kept.length ? kept : ids;
}
