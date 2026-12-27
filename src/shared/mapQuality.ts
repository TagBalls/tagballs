/* A basic map quality score, 0 to 100, from the map alone (not from votes or plays). Shared, so the map browser, the
 map page and the server's sorts all agree. It tells real arenas from tiny or near-empty ones:

   size       25  playable floor (reachable from the flags and spawns)
   walls      20  how much wall shape there is for the floor it holds (an empty box scores 0)
   variety    20  kinds of things on it: boosts, powerups, bombs, spikes, gates, portals, team tiles, ramps, ...
   amount     15  how many of them, each kind capped so a spike carpet can't carry a map
   basics     10  both teams have a flag (or their goal; the egg in Eggball) and a spawn
   symmetry   10  how close it is to a mirror or a half turn of itself, teams swapped

 Maps under DRAFT_QUALITY are "Draft quality": they stay playable and listed but leave the hot and top sorts.
 Calibrated on the built-in maps (scripts/map-versions-test.ts prints the table). */
import { MAT_CHAR, type MapDef, type WallMat } from './map';
import { drawnCells, placePieces, resolveDrawn } from './wallShapes';

export const DRAFT_QUALITY = 40;
/* the scorer's version: bump it with any change to how a map scores (scripts/mapscore-cache-test.ts fails until you
   do), so the built-in maps' stored scores (server/mapQuality.ts builtinScoresCached) are worked out again */
export const QUALITY_VERSION = 1;

export interface MapQuality {
  score: number;
  draft: boolean;
  parts: { size: number; walls: number; variety: number; amount: number; basics: number; symmetry: number };
  /* reachable floor tiles */
  floor: number;
  /* the measurements behind each part, for explaining the score (qualityFacts) */
  facts: QualityFacts;
}

interface QualityFacts {
  /* wall edges and corners around the floor, as a multiple of an empty square box holding the same floor */
  wallShape: number;
  /* the kinds of pieces on it (names), and how many pieces counted (each kind up to its cap) */
  kinds: string[];
  pieces: number;
  flags: boolean;
  /* teams with somewhere to spawn: 0, 1 or 2 */
  spawns: number;
  /* the share of floor that matches its mirror (0 to 1), and how much of the symmetry part counts so far (0 to 1) */
  mirror: number;
  symWeight: number;
}

const SOLID = new Set(['#', '=', '~', '&', '$']);
/* (a stand-in tile for the counts: a void tile at a Knockout platform's edge) */
const VOID_EDGE = '\u0001';
const DIAG = new Set(['7', '9', '1', '3']);
/* feature kinds: the tiles that make each, and how many count toward "amount" */
const KINDS: { tiles: string; cap: number; name: string }[] = [
  { tiles: 'omn', cap: 8, name: 'boosts' },
  { tiles: '%', cap: 4, name: 'powerups' },
  { tiles: '@', cap: 4, name: 'bombs' },
  { tiles: '*', cap: 10, name: 'spikes' },
  /* gates are counted as tiles, roughly groups */
  { tiles: 'gkhjUIJK', cap: 4, name: 'gates' },
  { tiles: 'x', cap: 4, name: 'buttons' },
  { tiles: 'p', cap: 4, name: 'portals' },
  { tiles: '()±', cap: 4, name: 'team tiles' },
  { tiles: '<>^vAFZX', cap: 4, name: 'ramps' },
  { tiles: 'iu', cap: 3, name: 'ice or mud' },
  { tiles: '=', cap: 3, name: 'rubber walls' },
  { tiles: '~', cap: 3, name: 'cushion walls' },
  { tiles: 'NSEWHLMC', cap: 3, name: 'one-way walls' },
  { tiles: '8462fyla', cap: 4, name: 'conveyors' },
  { tiles: 'tT', cap: 4, name: 'timed doors' },
  { tiles: 'O', cap: 4, name: 'bumpers' },
  { tiles: 'G', cap: 3, name: 'black holes' },
  { tiles: 'z', cap: 3, name: 'shock floors' },
  { tiles: '?', cap: 3, name: 'water' },
  { tiles: '§', cap: 3, name: 'sand' },
  { tiles: '°', cap: 3, name: 'ball pits' },
  { tiles: 'w', cap: 3, name: 'white holes' },
  { tiles: 'c', cap: 4, name: 'checkpoints' },
  { tiles: 'dD', cap: 4, name: 'button walls' },
  { tiles: '&$', cap: 3, name: 'sticky walls' },
  { tiles: '}{!;', cap: 4, name: 'stairs' },
  { tiles: '÷', cap: 3, name: 'crumbling floor' },
  /* Knockout (shared/knock.ts): the void round the platform is the drop, its hazard (VOID_EDGE: each void tile at the
     platform's edge once) */
  { tiles: VOID_EDGE, cap: 8, name: 'drops' },
];
/* full marks for each measurement (the ramps in score() below) */
const QUALITY_FULL = { floor: 1100, wallShape: 3.2, kinds: 5, pieces: 24, mirror: 0.95, minFloor: 250 };
const SWAP: Record<string, string> = { R: 'B', B: 'R', r: 'b', b: 'r', m: 'n', n: 'm', h: 'j', j: 'h', '(': ')', ')': '(', '[': ']', ']': '[' };
/* tile classes for symmetry: walls of any shape match each other, floors match floors */
/* pieces that point (conveyors, one-way walls) or start one way or the other (timed doors) match any of their kind */
const SAME: Record<string, string> = { '4': '8', '6': '8', '2': '8', f: '8', y: '8', l: '8', a: '8', S: 'N', E: 'N', W: 'N', H: 'N', L: 'N', M: 'N', C: 'N', T: 't', P: '.' };
const cls = (c: string | undefined) => (c === undefined || SOLID.has(c) || DIAG.has(c) ? '#' : c === '.' || c === 'i' || c === 'u' || c === 'z' || c === '?' ? '.' : SAME[c] ?? c);

/* the four neighbours (kept, not made again for every cell: big maps have over half a million) */
const DIRS: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ramp = (v: number, lo: number, hi: number) => clamp01((v - lo) / (hi - lo));

const cache = new WeakMap<object, MapQuality>();
export type QDef = Pick<MapDef, 'tiles' | 'mode' | 'spawnZones' | 'gravity' | 'wallMat' | 'shapes' | 'drawn' | 'layers'> & { holdWin?: MapDef['holdWin']; goal?: MapDef['goal'] };

export function mapQuality(def: QDef): MapQuality {
  /* (multi-layer maps aren't cached: the key is the ground's tiles alone) */
  if (def.layers?.length || def.holdWin || def.goal) return score(def);
  const hit = cache.get(def.tiles);
  if (hit) return hit;
  const q = score(def);
  cache.set(def.tiles, q);
  return q;
}

/* Uncached, for the editor: the cache above is keyed by the tiles alone, so a change of mode or spawn zones on the
   same tiles would read an old score. */
export const mapQualityNow = (def: QDef): MapQuality => score(def);

/* `what`: what the part measures, in plain words */
export const QUALITY_PARTS: { key: keyof MapQuality['parts']; label: string; max: number; what: string }[] = [
  { key: 'size', label: 'Size', max: 25, what: 'Floor a ball can reach from the flags and spawns.' },
  { key: 'walls', label: 'Wall shape', max: 20, what: 'How much the walls shape the floor: corners, pillars and lanes. Compared with an empty box of the same size.' },
  { key: 'amount', label: 'Pieces', max: 15, what: 'How many boosts, spikes, powerups and other pieces. Each kind counts up to a limit, so a spike carpet can’t carry a map.' },
  { key: 'variety', label: 'Variety', max: 20, what: 'How many different kinds of pieces.' },
  { key: 'basics', label: 'Flags and spawns', max: 10, what: 'Both teams have a flag (or a goal) and a place to spawn.' },
  { key: 'symmetry', label: 'Symmetry', max: 10, what: 'How closely one half mirrors the other, teams swapped. Counts in full once the map has walls and pieces.' },
];

const pct = (v: number) => `${Math.round(v * 100)}%`;
/* Your map's number for a part and what full marks needs, e.g. ["312 tiles", "Full at 1,100"] */
export function qualityFacts(q: MapQuality, key: keyof MapQuality['parts'], mode: MapDef['mode'] = 'ctf'): { now: string; full: string } {
  const f = q.facts, F = QUALITY_FULL;
  switch (key) {
    case 'size':
      return { now: `${q.floor.toLocaleString()} tiles`, full: q.floor < F.minFloor ? `Playable from ${F.minFloor}, full at ${F.floor.toLocaleString()}` : `Full at ${F.floor.toLocaleString()}` };
    case 'walls':
      return { now: `${f.wallShape.toFixed(1)}× an empty box`, full: `Full at ${F.wallShape}×` };
    case 'amount':
      return { now: `${f.pieces} counted`, full: `Full at ${F.pieces}` };
    case 'variety':
      return { now: f.kinds.length ? `${f.kinds.length}: ${f.kinds.join(', ')}` : 'None yet', full: `Full at ${F.kinds} kinds` };
    case 'basics': {
      const flag = mode === 'ctf' ? 'Flags' : 'Flag and goals';
      return { now: `${flag} ${f.flags ? 'yes' : 'missing'}, spawns ${f.spawns === 2 ? 'both' : f.spawns === 1 ? 'one team' : 'missing'}`, full: 'Full with both' };
    }
    case 'symmetry':
      return { now: `${pct(f.mirror)} matching${f.symWeight < 1 ? `, counts ${pct(f.symWeight)}` : ''}`, full: `Full at ${pct(F.mirror)}` };
  }
}

/* The part furthest from full marks and a one-line tip for it, or null when every part is close to full. */
export function qualityTip(q: MapQuality, mode: MapDef['mode'] = 'ctf'): { key: keyof MapQuality['parts']; tip: string } | null {
  if (q.floor < 250) return { key: 'size', tip: 'Too small to play. Make the floor bigger.' };
  let worst: (typeof QUALITY_PARTS)[number] | null = null, gap = 0.1;
  for (const p of QUALITY_PARTS) {
    const g = 1 - q.parts[p.key] / p.max;
    if (g > gap) { gap = g; worst = p; }
  }
  if (!worst) return null;
  const goal = mode === 'ctf' ? 'a flag' : mode === 'egg' ? 'a goal and the egg' : 'a goal and the flag';
  const tips: Record<keyof MapQuality['parts'], string> = {
    size: 'Add more floor. Bigger arenas score higher.',
    walls: 'Shape the walls with corners, pillars and lanes.',
    amount: 'Add more boosts, spikes and powerups.',
    variety: 'Mix in more kinds: boosts, powerups, bombs, gates, portals.',
    basics: `Give both teams ${goal} and a spawn.`,
    symmetry: 'Make both halves match. Try Rebuild right half.',
  };
  return { key: worst.key, tip: tips[worst.key] };
}

/* A multi-layer map (mapLayers.ts): each layer scored on its own, then put together. Size and pieces add up, wall
   shape and symmetry are each layer's weighted by its floor, kinds are all the layers' together, and flags and spawns
   count wherever they are. */
function layeredScore(def: QDef): MapQuality {
  const parts = [def, ...def.layers!.map((L) => ({ ...def, layers: undefined, tiles: L.tiles, spawnZones: undefined, wallMat: L.wallMat, shapes: L.shapes, drawn: L.drawn }))].map((d) => score({ ...d, layers: undefined }));
  const floor = parts.reduce((a, q) => a + q.floor, 0);
  const wf = (f: (q: MapQuality) => number) => (floor ? parts.reduce((a, q) => a + f(q) * q.floor, 0) / floor : 0);
  const ratio = wf((q) => q.facts.wallShape);
  const kindNames = KINDS.filter((k) => parts.some((q) => q.facts.kinds.includes(k.name))).map((k) => k.name);
  const amount = parts.reduce((a, q) => a + q.facts.pieces, 0);
  const all = [def.tiles, ...def.layers!.map((L) => L.tiles)].map((t) => t.join('')).join('');
  const has = (c: string) => all.includes(c);
  const zones = (def.spawnZones ?? []).map((z) => z.team);
  const goals = has('[') && has(']');
  const home = (team: 1 | 2) => (def.mode === 'ctf' ? has(team === 1 ? 'R' : 'B') : has(team === 1 ? '[' : ']'));
  const anySpawn = !!def.goal && (has('r') || has('b') || zones.length > 0);
  const spawnR = anySpawn || has('r') || zones.includes(1) || home(1), spawnB = anySpawn || has('b') || zones.includes(2) || home(2);
  /* (the new modes: Frisbee needs its disc spot and goals; Race, Infection, Light trails and Hangout need nothing more) */
  /* (Reach the goal, shared/goal.ts: no flags needed) */
  const flags = def.goal ? true : def.mode === 'ctf' ? has('R') && has('B') : def.mode === 'nf' ? has('Y') && (goals || !!def.holdWin) : def.mode === 'egg' || def.mode === 'disc' ? has('e') && goals : def.mode === 'rally' ? has('Q') && goals : true;
  const size = 25 * ramp(floor, 150, QUALITY_FULL.floor);
  const walls = 20 * ramp(ratio, 1.15, QUALITY_FULL.wallShape);
  const variety = 20 * ramp(kindNames.length, 0, QUALITY_FULL.kinds);
  const amountPts = 15 * ramp(amount, 0, QUALITY_FULL.pieces);
  const basics = (flags ? 6 : 0) + (spawnR && spawnB ? 4 : spawnR || spawnB ? 2 : 0);
  const sym = wf((q) => q.facts.mirror);
  const symWeight = ramp(walls + variety + amountPts, 0, 25);
  const symmetry = 10 * ramp(sym, 0.6, QUALITY_FULL.mirror) * symWeight;
  let total = size + walls + variety + amountPts + basics + symmetry;
  if (floor < QUALITY_FULL.minFloor) total = Math.min(total, DRAFT_QUALITY - 1);
  const sc = Math.round(clamp01(total / 100) * 100);
  const round = (v: number) => Math.round(v * 10) / 10;
  return {
    score: sc,
    draft: sc < DRAFT_QUALITY,
    parts: { size: round(size), walls: round(walls), variety: round(variety), amount: round(amountPts), basics, symmetry: round(symmetry) },
    floor,
    facts: { wallShape: round(ratio), kinds: kindNames, pieces: amount, flags, spawns: (spawnR ? 1 : 0) + (spawnB ? 1 : 0), mirror: sym, symWeight },
  };
}

function score(def: QDef): MapQuality {
  if (def.layers?.length) return layeredScore(def);
  let rows = def.tiles;
  const h = rows.length;
  const w = h ? Math.max(...rows.map((r) => r.length)) : 0;
  /* curved pieces and drawn walls: their cells are wall, and their edges count as corners do */
  const curve = new Set<number>();
  if (def.shapes || def.drawn?.length) {
    const g = rows.map((r) => r.padEnd(w, '#').split(''));
    for (const p of placePieces(def.shapes, w, h)) for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) {
      if (p.cover[j * p.w + i]) { g[p.y + j][p.x + i] = '#'; curve.add((p.y + j) * w + p.x + i); }
    }
    for (const d of resolveDrawn(def.drawn, w, h)) if (!d.ghost && !d.ow) for (const k of drawnCells(d, w, h)) {
      const c = g[(k / w) | 0][k % w];
      if (c === '#' || DIAG.has(c)) continue;
      g[(k / w) | 0][k % w] = '#';
      curve.add(k);
    }
    rows = g.map((r) => r.join(''));
  }
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? '#' : rows[y][x] ?? '#');
  /* Knockout: empty space is the drop, not floor (elsewhere it's floor you see the background through), so the
     platform's edge is the arena's shape, as walls are on other maps */
  const knock = def.mode === 'knock';
  const open = (c: string) => !SOLID.has(c) && !DIAG.has(c) && !(knock && c === ' ');

  /* playable floor: reachable from the flags, spawns and goals (all open tiles when there are none) */
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ('RBYrbQe[]'.includes(at(x, y)) && !seen[y * w + x]) { seen[y * w + x] = 1; stack.push(y * w + x); }
  for (const z of def.spawnZones ?? []) {
    const k = (z.y | 0) * w + (z.x | 0);
    if (z.x >= 0 && z.y >= 0 && z.x < w && z.y < h && open(at(z.x | 0, z.y | 0)) && !seen[k]) { seen[k] = 1; stack.push(k); }
  }
  if (!stack.length) for (let k = 0; k < w * h; k++) if (open(at(k % w, (k / w) | 0))) { seen[k] = 1; stack.push(k); }
  while (stack.length) {
    const k = stack.pop()!;
    const x = k % w, y = (k / w) | 0;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const nk = ny * w + nx;
      /* portals jump, but every portal is itself reachable floor, so plain flood fill is close enough */
      if (!seen[nk] && open(at(nx, ny))) { seen[nk] = 1; stack.push(nk); }
    }
  }
  let floor = 0, edges = 0, diags = 0;
  const counts: Record<string, number> = {};
  const faced = new Set<number>();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = at(x, y);
      if (!seen[y * w + x]) continue;
      floor++;
      counts[c] = (counts[c] ?? 0) + 1;
      for (const [dx, dy] of DIRS) {
        const n = at(x + dx, y + dy);
        if (!open(n)) { edges++; if (DIAG.has(n) || curve.has((y + dy) * w + x + dx)) diags++; }
        if (knock && n === ' ') {
          const vk = (y + dy) * w + (x + dx);
          if (!faced.has(vk)) { faced.add(vk); counts[VOID_EDGE] = (counts[VOID_EDGE] ?? 0) + 1; }
        }
        /* rubber and cushion walls are wall, so they count where a ball can reach them (each tile once) */
        /* (a wall or corner made of a material counts as that material) */
        const mt = n === '=' || n === '~' || n === '&' || n === '$' ? n : (n === '#' || DIAG.has(n)) && def.wallMat ? MAT_CHAR[def.wallMat[`${x + dx},${y + dy}`] as WallMat] : undefined;
        if (mt) {
          const wk = (y + dy) * w + (x + dx);
          if (!faced.has(wk)) { faced.add(wk); counts[mt] = (counts[mt] ?? 0) + 1; }
        }
      }
    }
  }
  const n = (tiles: string) => [...tiles].reduce((a, c) => a + (counts[c] ?? 0), 0);

  /* size: 150 floor tiles is nothing, 1100 is a full arena */
  const size = 25 * ramp(floor, 150, QUALITY_FULL.floor);
  /* walls: boundary edges against the perimeter of an empty square holding the same floor; corners add a little */
  const ratio = floor ? (edges + diags * 0.5) / (4 * Math.sqrt(floor)) : 0;
  const walls = 20 * ramp(ratio, 1.15, QUALITY_FULL.wallShape);
  /* variety and amount */
  let kinds = 0, amount = 0;
  for (const k of KINDS) {
    const v = n(k.tiles);
    if (v) kinds++;
    amount += Math.min(v, k.cap);
  }
  const kindNames = KINDS.filter((k) => n(k.tiles) > 0).map((k) => k.name);
  const variety = 20 * ramp(kinds, 0, QUALITY_FULL.kinds);
  const amountPts = 15 * ramp(amount, 0, QUALITY_FULL.pieces);
  /* basics: what each mode needs on both sides */
  const zones = (def.spawnZones ?? []).map((z) => z.team);
  const goals = n('[') > 0 && n(']') > 0;
  const home = (team: 1 | 2) => (def.mode === 'ctf' ? n(team === 1 ? 'R' : 'B') > 0 : n(team === 1 ? '[' : ']') > 0);
  /* (Reach the goal: everyone starts from whatever spawn there is, so one is enough) */
  const anySpawn = !!def.goal && (n('r') > 0 || n('b') > 0 || zones.length > 0);
  const spawnR = anySpawn || n('r') > 0 || zones.includes(1) || home(1), spawnB = anySpawn || n('b') > 0 || zones.includes(2) || home(2);
  /* (the new modes: Frisbee needs its disc spot and goals; Race, Infection, Light trails and Hangout need nothing more) */
  const flags = def.goal ? true : def.mode === 'ctf' ? n('R') > 0 && n('B') > 0 : def.mode === 'nf' ? n('Y') > 0 && goals : def.mode === 'egg' || def.mode === 'disc' ? n('e') > 0 && goals : def.mode === 'rally' ? n('Q') > 0 && goals : true;
  const basics = (flags ? 6 : 0) + (spawnR && spawnB ? 4 : spawnR || spawnB ? 2 : 0);
  /* symmetry: the better of a half turn and a left-right or top-bottom mirror, teams swapped */
  let sym = 0;
  if (floor) {
    /* each cell's class and its team-swapped class, worked out once for every test (big maps have over half a million
       cells); -1: not open */
    const mine: string[] = new Array(w * h), theirs: string[] = new Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = at(x, y);
      theirs[y * w + x] = cls(a);
      mine[y * w + x] = open(a) ? cls(SWAP[a] ?? a) : '';
    }
    /* a half turn, a left-right mirror, a top-bottom mirror; square maps can mirror across a diagonal */
    const tests = w === h ? 5 : 3;
    for (let t = 0; t < tests; t++) {
      let same = 0, all = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const a = mine[y * w + x];
          if (!a) continue;
          const mx = t <= 1 ? w - 1 - x : t === 2 ? x : t === 3 ? y : w - 1 - y;
          const my = t === 0 || t === 2 ? h - 1 - y : t === 1 ? y : t === 3 ? x : h - 1 - x;
          all++;
          if (a === theirs[my * w + mx]) same++;
        }
      }
      sym = Math.max(sym, all ? same / all : 0);
    }
  }
  /* an empty box is perfectly symmetric, so symmetry counts only as far as there's something on the map */
  const symWeight = ramp(walls + variety + amountPts, 0, 25);
  const symmetry = 10 * ramp(sym, 0.6, QUALITY_FULL.mirror) * symWeight;
  const parts = { size, walls, variety, amount: amountPts, basics, symmetry };
  let total = size + walls + variety + amountPts + basics + symmetry;
  /* a map that's too small to play stays a draft whatever is on it */
  if (floor < QUALITY_FULL.minFloor) total = Math.min(total, DRAFT_QUALITY - 1);
  const s = Math.round(clamp01(total / 100) * 100);
  const round = (v: number) => Math.round(v * 10) / 10;
  return {
    score: s,
    draft: s < DRAFT_QUALITY,
    parts: { size: round(size), walls: round(walls), variety: round(variety), amount: round(amountPts), basics, symmetry: round(symmetry) },
    floor,
    facts: { wallShape: round(ratio), kinds: kindNames, pieces: amount, flags, spawns: (spawnR ? 1 : 0) + (spawnB ? 1 : 0), mirror: sym, symWeight },
  };
}
