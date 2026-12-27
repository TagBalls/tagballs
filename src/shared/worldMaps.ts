import type { MapDef } from './map';
import type { Door, DoorOut } from './world';
import { HANG_DOORS_LIVE } from './hangDoorsLive';
import { HANG_MAPS, HANGOUT_MAP_ID } from './maps/hangout';
import { lazyRecord } from './maps/lazy';
import { LAB_GRAPPLE_CAVE, LAB_THRUSTERS } from './maps/abilities';
import { HANGOUT_PLACES, PLACE_BY_MAP } from './hangoutPlaces';

const plaza: MapDef = {
  id: 'world-plaza',
  name: 'Plaza',
  author: 'TagBalls',
  mode: 'hang',
  description: 'The world starts here. Doors lead to other places.',
  tiles: [
    '########################',
    '#......................#',
    '#......................#',
    '#....r............b....#',
    '#......................#',
    '#......................#',
    '#P....................P#',
    '#......................#',
    '#......................#',
    '#....r............b....#',
    '#......................#',
    '#......................#',
    '########################',
  ],
  signs: { '1,6': 'My home', '22,6': 'Garden' },
  doors: [
    { id: 'home', at: [1, 6], out: 'e', to: { home: 'mine' }, label: 'My home' },
    { id: 'garden', at: [22, 6], out: 'w', to: { map: 'world-garden', door: 'plaza' }, label: 'Garden' },
  ],
};

const garden: MapDef = {
  id: 'world-garden',
  name: 'Garden',
  author: 'TagBalls',
  mode: 'hang',
  description: 'A quiet garden off the Plaza.',
  tiles: [
    '######################',
    '#....................#',
    '#...####....####.....#',
    '#...####....####..r..#',
    '#....................#',
    '#P...................#',
    '#....................#',
    '#...####....####..b..#',
    '#...####....####.....#',
    '#....................#',
    '######################',
  ],
  signs: { '1,5': 'Plaza' },
  doors: [{ id: 'plaza', at: [1, 5], out: 'e', to: { map: 'world-plaza', door: 'garden' }, label: 'Plaza' }],
};

const PLACE_LINKS: Readonly<Record<string, Readonly<Record<string, readonly [number, number, DoorOut]>>>> = {
  plaza: { playground: [1, 4, 'e'], rink: [1, 8, 'e'], treetop: [22, 4, 'w'], 'grapple-cave': [22, 6, 'w'], 'thruster-sky': [22, 8, 'w'] },
  playground: { plaza: [1, 14, 'e'], rink: [1, 16, 'e'], treetop: [1, 18, 'e'], 'grapple-cave': [1, 20, 'e'], 'thruster-sky': [1, 22, 'e'] },
  rink: { home: [12, 26, 'e'], plaza: [12, 20, 'e'], playground: [12, 17, 'e'], treetop: [12, 23, 'e'], 'grapple-cave': [12, 29, 'e'], 'thruster-sky': [12, 32, 'e'] },
  treetop: { plaza: [1, 33, 'e'], playground: [74, 33, 'w'], rink: [74, 24, 'w'], 'grapple-cave': [1, 30, 'e'], 'thruster-sky': [74, 30, 'w'] },
  'grapple-cave': { plaza: [1, 18, 'e'], playground: [1, 15, 'e'], rink: [1, 11, 'e'], treetop: [70, 18, 'w'], 'thruster-sky': [70, 15, 'w'] },
  'thruster-sky': { plaza: [1, 32, 'e'], playground: [1, 29, 'e'], rink: [1, 25, 'e'], treetop: [48, 32, 'w'], 'grapple-cave': [48, 29, 'w'] },
};

function place(src: MapDef | undefined, id: string, description: string, door: Omit<Door, 'id' | 'to' | 'label'>, edit?: (set: (x: number, y: number, c: string) => void, def: MapDef) => void): MapDef {
  if (!src) throw new Error(`worldMaps: no source map for ${id}`);
  const def = JSON.parse(JSON.stringify(src)) as MapDef;
  const g = def.tiles.map((r) => [...r]);
  const set = (x: number, y: number, c: string) => {
    if (!g[y] || g[y][x] === undefined) throw new Error(`worldMaps: ${id} has no tile ${x},${y}`);
    g[y][x] = c;
  };
  for (const row of g) for (let x = 0; x < row.length; x++) row[x] = row[x] === 'R' ? 'r' : row[x] === 'B' ? 'b' : row[x];
  edit?.(set, def);
  def.id = id;
  def.name = PLACE_BY_MAP[id]?.name ?? def.name;
  def.mode = 'hang';
  def.description = description;
  const homeAt = HANG_DOORS_LIVE ? PLACE_LINKS[PLACE_BY_MAP[id]?.id ?? '']?.home : undefined;
  def.doors = [{ id: 'home', ...(homeAt ? { at: [homeAt[0], homeAt[1]] as [number, number], out: homeAt[2] } : door), to: { home: 'mine' }, label: 'Home' }];
  if (def.signs) {
    for (const [k, v] of Object.entries(def.signs)) {
      const left = v.replace(/\bHangout\.\s*/g, '').replace(/\s*No score, no clock\.\s*/gi, ' ').trim();
      if (left && !/^[A-Z][a-z]*\.$/.test(left)) def.signs[k] = left;
      else delete def.signs[k];
    }
  }
  if (HANG_DOORS_LIVE) {
    const me = PLACE_BY_MAP[id]?.id ?? '';
    for (const p of HANGOUT_PLACES) {
      const at = PLACE_LINKS[me]?.[p.id];
      if (at) def.doors.push({ id: p.id, at: [at[0], at[1]], out: at[2], to: { map: p.map, door: me }, label: p.name });
    }
    for (const d of def.doors) {
      const [x, y] = d.at, ax = x + (d.out === 'e' ? 1 : d.out === 'w' ? -1 : 0);
      set(x, y, 'P');
      (def.signs ??= {})[`${x},${y}`] = d.label ?? '';
      if (def.gravity && g[y + 1]?.[x] !== '#') for (const lx of [x, ax]) set(lx, y + 1, '#');
    }
  }
  def.tiles = g.map((r) => r.join(''));
  /* (a prop placed by hand within DOOR_CLEAR tiles of a door to another place (two more above it: vines hang) is left out: the door's margin, and its
     sign and marker stay in view; scripts/hang-doors-test.ts checks none is left in a margin or in a ledge) */
  const links = def.doors.filter((d) => d.id !== 'home');
  const items: never[] = [];
  if (items.length) def.art = { layers: def.art?.layers ?? [], decor: { a: 'mine', items } };
  return def;
}

const CAVE_CHECKPOINTS = [10, 24, 30, 42, 48, 62];
const PLAZA_FOUNTAIN: readonly [number, number][] = [[11, 5], [12, 5], [11, 6], [12, 6]];

/* the places, made on first use (shared/maps/lazy.ts: nothing built at load, scripts/maps-lazy-test.ts) */
function buildPlaces(): Record<string, MapDef> {
  /* Playground: the ball pit, sand, ice, pool, crates and trampolines. Door: the bottom left corner of the side path. */
  const pgPlace = place(HANG_MAPS.find((m) => m.id === 'hangout'), 'world-playground', 'A ball pit, sand, ice, a pool, crates and trampolines.', { at: [1, 32], out: 'e' });
  const rinkPlace = place(HANG_MAPS.find((m) => m.id === 'hangout-rink'), 'world-rink', 'Ride the ramps, the walls and the roof. Endless boost and jumps.', { at: [4, 26], out: 'e' }, (_set, def) => {
    delete def.view;
  });
  /* Treetop: springs, an updraft, a loop, a cannon and a low gravity moon deck. Door: the far end of the cannon ledge. */
  const treePlace = place(HANG_MAPS.find((m) => m.id === HANGOUT_MAP_ID), 'world-treetop', 'Springs, an updraft, a loop, a cannon and a low gravity moon deck.', { at: [74, 11], out: 'w' });
  /* Grapple cave: three spike pits to swing over with the grapple (and heavy). A checkpoint on each side of every pit, so a
     fall puts you back at its edge whichever way you go. Door: high in the top left corner, reached by the rope. */
  const cavePlace = place(LAB_GRAPPLE_CAVE, 'world-grapple-cave', 'Swing over three spike pits. Space grapples, Shift goes heavy.', { at: [1, 4], out: 'e' }, (set) => {
    const fy = LAB_GRAPPLE_CAVE.tiles.length - 2;
    for (const x of CAVE_CHECKPOINTS) set(x, fy, 'c');
  });
  /* Thruster sky: fly round the spiked tower and the floating rocks; fuel refills on the ground. Door: the top left
     corner. */
  const skyPlace = place(LAB_THRUSTERS, 'world-thruster-sky', 'Fly round the tower and the floating rocks. Fuel refills on the ground.', { at: [1, 1], out: 'e' });

  const plazaPlace = place(plaza, 'world-hangout-plaza', 'Meet people, then head out to the other places.', { at: [1, 6], out: 'e' }, (set, def) => {
    for (const [x, y] of PLAZA_FOUNTAIN) set(x, y, '#');
    set(1, 6, '.');
    set(22, 6, '.');
    delete def.signs;
  });
  return Object.fromEntries([plazaPlace, pgPlace, rinkPlace, treePlace, cavePlace, skyPlace].map((m) => [m.id, m]));
}

/* the Hangouts places by map id */
export const PLACE_MAPS: Readonly<Record<string, MapDef>> = lazyRecord(buildPlaces);
/* a first-party world map id, without making the places (Home's Hangout skips these rooms) */
export const isWorldMap = (id: string): boolean => id === plaza.id || id === garden.id || !!PLACE_BY_MAP[id];

export const WORLD_MAPS: Readonly<Record<string, MapDef>> = lazyRecord(() => ({ [plaza.id]: plaza, [garden.id]: garden, ...PLACE_MAPS }));
/* where a world visit starts */
export const WORLD_HUB = plaza.id;
