import { validateMap, type MapDef } from './map';
import { MARS_MAX } from './constants';
import { mapLimitProblem } from './mapLimits';

/* RGB → our tile character. */
export const COLORS: Record<string, string> = {
  '0,0,0': ' ', /* empty space: background, not wall */
  '212,212,212': '.', /* floor */
  '255,255,255': '.', /* floor, as some editors export it */
  '120,120,120': '#', /* wall */
  '64,128,80': '7', /* wall, solid top-left */
  '64,80,128': '9', /* wall, solid top-right */
  '128,112,64': '1', /* wall, solid bottom-left */
  '128,64,112': '3', /* wall, solid bottom-right */
  '55,55,55': '*', /* spike */
  '185,122,87': 'x', /* button */
  '0,117,0': 'gate', /* gate: state comes from JSON fields */
  '255,128,0': '@', /* bomb */
  '0,255,0': '%', /* powerup */
  '255,255,0': 'o', /* boost */
  '255,115,115': 'm', /* red boost */
  '115,115,255': 'n', /* blue boost */
  '220,186,186': '(', /* red team tile */
  '187,184,221': ')', /* blue team tile */
  '220,220,186': '±', /* yellow team tile: our neutral speed tile */
  '255,0,0': 'R',
  '0,0,255': 'B',
  '128,128,0': 'Y',
  '155,0,0': 'r', /* red spawn */
  '0,0,155': 'b', /* blue spawn */
  '185,0,0': '[', /* red end zone */
  '25,0,148': ']', /* blue end zone */
  '202,192,0': 'p', /* portal */
  '204,51,0': 'p', /* red portal: our red team portal (PORTAL_TEAM) */
  '0,102,204': 'p', /* blue portal: our blue team portal */
  '32,32,32': 'G', /* gravity well: our black hole */
};
export const PORTAL_TEAM: Record<string, number> = { '204,51,0': 1, '0,102,204': 2 };
/* Tiles we read but can't play yet; they become floor. */
const UNSUPPORTED: Record<string, string> = {
  '255,128,128': 'potato flags',
  '128,128,255': 'potato flags',
  '101,101,0': 'potato flags',
};

/* A color a few shades off a known tile (a hand-painted map, a lossy export) reads as that tile. */
const KNOWN = Object.entries(COLORS).map(([k, c]) => [k.split(',').map(Number), c] as const);
function nearKey(rgb: string) {
  const [r, g, b] = rgb.split(',').map(Number);
  let best: string | undefined, bestD = 25;
  for (const [[kr, kg, kb]] of KNOWN) {
    const d = Math.abs(r - kr) + Math.abs(g - kg) + Math.abs(b - kb);
    if (d < bestD) { bestD = d; best = `${kr},${kg},${kb}`; }
  }
  return best;
}

interface ClassicGameJson {
  info?: { name?: string; author?: string; gameMode?: string };
  /* timer: -1 keeps the switch's gates changed for the rest of the game (the gravity league's checkpoint hubs); the
     other values (0, positive, other negatives) are not read yet, as their meaning isn't known */
  switches?: Record<string, { toggle?: { pos?: { x: number; y: number } }[]; timer?: unknown }>;
  fields?: Record<string, { defaultState?: string }>;
  portals?: Record<string, { destination?: { x: number; y: number }; cooldown?: number }>;
  spawnPoints?: { red?: { x: number; y: number; radius?: number }[]; blue?: { x: number; y: number; radius?: number }[] };
  marsballs?: { x?: unknown; y?: unknown }[];
}

const key = (s: string): [number, number] | null => {
  const [x, y] = s.split(',').map(Number);
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
};

export interface ImportResult {
  def: MapDef;
  warnings: string[];
  errors: string[];
}

export function fromClassicGame(
  width: number,
  height: number,
  rgba: Uint8Array | Uint8ClampedArray,
  json: ClassicGameJson | null,
  meta: { name?: string; author?: string; source?: string; url?: string } = {},
): ImportResult {
  const warnings = new Set<string>();
  const unknown = new Set<string>();
  const grid: string[][] = [];
  const tileTeam: Record<string, number> = {};
  for (let y = 0; y < height; y++) {
    const row: string[] = [];
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const a = rgba[o + 3];
      const rgb = a < 128 ? '0,0,0' : `${rgba[o]},${rgba[o + 1]},${rgba[o + 2]}`;
      const known = COLORS[rgb] ? rgb : nearKey(rgb);
      let c = known ? COLORS[known] : undefined;
      if (c && !COLORS[rgb]) warnings.add('tiles a shade off a known color were read as that tile');
      if (known && PORTAL_TEAM[known]) tileTeam[`${x},${y}`] = PORTAL_TEAM[known];
      if (!c) {
        if (UNSUPPORTED[rgb]) warnings.add(`${UNSUPPORTED[rgb]} aren't in TagBalls yet, so they became floor`);
        else unknown.add(rgb);
        c = UNSUPPORTED[rgb] ? '.' : '#';
      }
      row.push(c);
    }
    grid.push(row);
  }
  if (unknown.size) warnings.add(`unknown tile color${unknown.size > 1 ? "s" : ""} ${[...unknown].join(" ")} became wall`);

  /* gates: default state from JSON fields */
  const fields = json?.fields ?? {};
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (grid[y][x] !== 'gate') continue;
    const st = fields[`${x},${y}`]?.defaultState ?? 'off';
    grid[y][x] = st === 'on' ? 'k' : st === 'red' ? 'h' : st === 'blue' ? 'j' : 'g';
  }

  /* spawn points from JSON are areas: anywhere clear within their radius, whatever tile the center is on */
  const spawnZones: NonNullable<MapDef['spawnZones']> = [];
  for (const [team, t] of [['red', 1], ['blue', 2]] as const) {
    for (const p of json?.spawnPoints?.[team] ?? []) {
      if (p.x >= 0 && p.y >= 0 && p.x < width && p.y < height) spawnZones.push({ team: t, x: p.x, y: p.y, r: p.radius ?? 0 });
    }
  }

  /* buttons → gates and bombs */
  const links: MapDef['links'] = [];
  const buttonHold: Record<string, number> = {};
  for (const [k, sw] of Object.entries(json?.switches ?? {})) {
    const b = key(k);
    if (!b || grid[b[1]]?.[b[0]] !== 'x') continue;
    const targets = (sw.toggle ?? []).map((t) => t.pos).filter((p): p is { x: number; y: number } => !!p).map((p) => [p.x, p.y] as [number, number]);
    if (targets.length) links.push({ button: b, targets });
    /* our stay-pressed button (MapDef.buttonHold below 0) */
    if (sw.timer === -1) buttonHold[`${b[0]},${b[1]}`] = -1;
  }

  /* portals: a link both ways becomes a pair; anything else is a one-way trip, to a portal or to any open tile */
  const portals: MapDef['portals'] = [];
  const oneWay: NonNullable<MapDef['oneWay']> = [];
  const paired = new Set<string>();
  const used = new Set<string>();
  let blocked = 0;
  const trips: [string, [number, number], { x: number; y: number }, string][] = [];
  for (const [k, p] of Object.entries(json?.portals ?? {})) {
    const a = key(k);
    const d = p.destination;
    /* a destination on the portal itself or a tile touching it is no trip: an exit-only portal (Gumbo's two exits
       led one tile over, so rolling back onto one just moved you a tile, "a portal that goes to itself") */
    if (!a || !d || grid[a[1]]?.[a[0]] !== 'p' || (Math.abs(d.x - a[0]) <= 1 && Math.abs(d.y - a[1]) <= 1)) continue;
    const dc = grid[d.y]?.[d.x];
    if (dc === undefined || dc === '#') { blocked++; continue; }
    trips.push([k, a, d, dc]);
  }
  const reach = trips.some((t) => t[3] === ' ') ? rollable(grid, json, trips.filter((t) => t[3] !== ' ')) : null;
  let outside = 0;
  for (const [k, a, d, dc] of trips) {
    if (reach && dc === ' ' && !reach.has(`${d.x},${d.y}`)) { outside++; continue; }
    const kb = `${d.x},${d.y}`;
    const back = json?.portals?.[kb]?.destination;
    used.add(k);
    used.add(kb);
    if (dc === 'p' && back && back.x === a[0] && back.y === a[1]) {
      if (!paired.has(k)) portals.push([a, [d.x, d.y]]);
      paired.add(k);
      paired.add(kb);
    } else oneWay.push([a, [d.x, d.y]]);
  }
  if (blocked) warnings.add(`${blocked} portal${blocked > 1 ? 's' : ''} led into a wall and were left out`);
  if (outside) warnings.add(`${outside} portal${outside > 1 ? 's' : ''} led into empty space outside the walls and ${outside > 1 ? 'were' : 'was'} left out`);
  const portalRest: Record<string, number> = {};
  for (const [k, p] of Object.entries(json?.portals ?? {})) {
    const ms = (p as { cooldown?: unknown }).cooldown;
    if (typeof ms === 'number' && ms >= 0 && grid[key(k)?.[1] ?? -1]?.[key(k)?.[0] ?? -1] === 'p') portalRest[k] = Math.round(ms) / 1000;
  }
  /* a portal that goes nowhere and that nothing leads to does nothing */
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (grid[y][x] === 'p' && !used.has(`${x},${y}`)) {
      grid[y][x] = '.';
      delete tileTeam[`${x},${y}`];
      warnings.add('unlinked portals became floor');
    }
  }
  /* mars balls: a rally ball tile on its floor tile, which on any map but a rally one is a neutral heavy ball
     (constants.ts MARS_ID0), up to MARS_MAX */
  let mars = 0;
  for (const mb of Array.isArray(json?.marsballs) ? json!.marsballs! : []) {
    const x = Number(mb?.x), y = Number(mb?.y);
    if (!Number.isInteger(x) || !Number.isInteger(y) || grid[y]?.[x] !== '.') { warnings.add('a mars ball off the floor was left out'); continue; }
    if (mars >= MARS_MAX) { warnings.add(`a map has ${MARS_MAX} mars balls at most; the rest were left out`); continue; }
    grid[y][x] = 'Q';
    mars++;
  }

  const flat = grid.flat();
  /* a neutral flag and no team flags or end zones: nobody can score, so it's a hold-the-flag map (OFM: hold it longest,
     or past half the clock; shared/holdWin.ts) */
  const hold = flat.includes('Y') && !flat.includes('R') && !flat.includes('B') && !flat.includes('[') && !flat.includes(']');
  /* a neutral flag and one team's end zone (the gravity league's courses: carry it into the red one): our neutral flag
     needs both end zones, so the other team's goes on a wall tile closed in by wall, where no ball reaches it, and only
     that one color scores. No such wall tile: left as it was (it reads as capture the flag) */
  let sealed: [number, number] | null = null;
  if (!hold && flat.includes('Y') && flat.includes('[') !== flat.includes(']')) {
    sealed = sealedWall(grid);
    if (sealed) {
      const only = flat.includes('[') ? 'red' : 'blue';
      grid[sealed[1]][sealed[0]] = only === 'red' ? ']' : '[';
      warnings.add(`only ${only} has an end zone, so ${only === 'red' ? 'blue' : 'red'}’s was put inside the wall at ${sealed[0]},${sealed[1]}, where nobody can reach it`);
    }
  }
  const mode = hold || sealed || (flat.includes('Y') && flat.includes('[') && flat.includes(']')) ? 'nf' : 'ctf';
  const gravity = /grav/i.test(json?.info?.gameMode ?? '') ? IMPORT_GRAVITY : undefined;
  const name = (meta.name ?? json?.info?.name ?? 'Imported map').trim().slice(0, 40) || 'Imported map';
  const author = (meta.author ?? json?.info?.author ?? '').trim().slice(0, 40);
  const def: MapDef = {
    id: 'new',
    name,
    author,
    mode,
    gravity,
    holdWin: hold ? 2 : undefined,
    description: [hold ? 'Hold the flag longest to win.' : sealed ? `Score in the ${flat.includes('[') ? 'red' : 'blue'} end zone.` : mode === 'nf' ? 'Score in your own color’s end zone.' : '', author ? `Original by ${author}${/[.!?]$/.test(author) ? '' : '.'}` : ''].filter(Boolean).join(' ') || undefined,
    tiles: grid.map((r) => r.join('')),
    links,
    portals,
    oneWay,
    spawnZones: spawnZones.length ? spawnZones : undefined,
    portalRest: Object.keys(portalRest).length ? portalRest : undefined,
    buttonHold: Object.keys(buttonHold).length ? buttonHold : undefined,
    tileTeam: Object.keys(tileTeam).length ? tileTeam : undefined,
    scoreIn: mode === 'nf' && !hold ? 'own' : undefined,
    /* a gravity map with one end zone to carry the flag into (the gravity league's courses) is a course: its solo runs
       are timed for records (shared/runs.ts timedOf), as the editor's Timed runs setting does */
    timedRuns: gravity && sealed ? IMPORT_COURSE : undefined,
    /* it came from the classic game: it stays classic compatible until the maker turns that off */
    classic: true,
    source: { from: meta.source ?? 'ClassicGame format', author: author || 'unknown', url: meta.url },
  };
  return { def, warnings: [...warnings], errors: importErrors(def) };
}

/* A full wall tile no ball can reach: the first (row by row from the top left) with wall or the map's edge on all 8
   sides, else the first with wall or the edge on its 4 sides (a ball in a diagonal neighbor stays 0.67 tiles from its
   corner, more than a ball's radius). Empty space is floor, so it never counts as wall. null when there is none. */
function sealedWall(grid: string[][]): [number, number] | null {
  const wall = (x: number, y: number) => y < 0 || y >= grid.length || x < 0 || x >= grid[y].length || grid[y][x] === '#';
  for (const sides of [[[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]], [[0, -1], [-1, 0], [1, 0], [0, 1]]]) {
    for (let y = 0; y < grid.length; y++) for (let x = 0; x < grid[y].length; x++) {
      if (grid[y][x] === '#' && sides.every(([dx, dy]) => wall(x + dx, y + dy))) return [x, y];
    }
  }
  return null;
}

/* the two neighbours each corner wall's open half faces (shared/map.ts DIAG_OPEN) */
const CORNER_OPEN: Record<string, [number, number][]> = { '7': [[1, 0], [0, 1]], '9': [[-1, 0], [0, 1]], '1': [[1, 0], [0, -1]], '3': [[-1, 0], [0, -1]] };
/* Every tile a ball can roll to from where balls start (flags, spawn tiles, spawn points; with none of those, any
   tile but wall and empty space), as "x,y": through any tile but wall, a corner wall only by its open half, and
   through the given portal trips. Gates count as open (they open), spikes and the rest as passable. */
function rollable(grid: string[][], json: ClassicGameJson | null, trips: [string, [number, number], { x: number; y: number }, string][]): Set<string> {
  const at = (x: number, y: number) => grid[y]?.[x];
  const open = (c: string, dx: number, dy: number) => !CORNER_OPEN[c] || CORNER_OPEN[c].some(([ox, oy]) => ox === dx && oy === dy);
  const via = new Map<string, string[]>();
  for (const [, [ax, ay], d] of trips) via.set(`${ax},${ay}`, [...(via.get(`${ax},${ay}`) ?? []), `${d.x},${d.y}`]);
  const seen = new Set<string>();
  const todo: [number, number][] = [];
  const add = (x: number, y: number) => {
    const c = at(x, y);
    if (c === undefined || c === '#' || seen.has(`${x},${y}`)) return;
    seen.add(`${x},${y}`);
    todo.push([x, y]);
  };
  for (let y = 0; y < grid.length; y++) for (let x = 0; x < grid[y].length; x++) if ('RBYrb'.includes(grid[y][x])) add(x, y);
  for (const t of ['red', 'blue'] as const) for (const p of json?.spawnPoints?.[t] ?? []) add(p.x, p.y);
  if (!todo.length) for (let y = 0; y < grid.length; y++) for (let x = 0; x < grid[y].length; x++) if (grid[y][x] !== ' ') add(x, y);
  while (todo.length) {
    const [x, y] = todo.pop()!;
    const c = at(x, y)!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const n = at(x + dx, y + dy);
      if (n !== undefined && open(c, dx, dy) && open(n, -dx, -dy)) add(x + dx, y + dy);
    }
    for (const to of via.get(`${x},${y}`) ?? []) { const [tx, ty] = to.split(',').map(Number); add(tx, ty); }
  }
  return seen;
}

/* validateMap's errors, a piece limit's (shared/mapLimits.ts) with the map's own count beside the limit. Counted from
   the tiles this importer makes (one layer; of the limits' pieces only boosts o m n, bombs @, powerups %, black holes
   G, gates g h j k and portals p) and the lists it fills. */
function importErrors(def: MapDef): string[] {
  const over = mapLimitProblem(def);
  if (!over || over.hard) return validateMap(def);
  const t = def.tiles.join('');
  const n = (cs: string) => { let k = 0; for (const c of t) if (cs.includes(c)) k++; return k; };
  const count: [string, () => number][] = [
    ['Too many boosts, bombs and powerups:', () => n('omn@%')], ['Too many holes, gates and bumpers:', () => n('Gghjk')], ['Too many portals:', () => n('p')],
    ['Too many button links:', () => def.links?.length ?? 0], ['Too many portal pairs:', () => def.portals?.length ?? 0],
    ['Too many one-way portals:', () => def.oneWay?.length ?? 0], ['Too many spawn spots:', () => def.spawnZones?.length ?? 0],
  ];
  const c = count.find(([pre]) => over.msg.startsWith(pre))?.[1]();
  return validateMap(def).map((e) => (e === over.msg && c ? `${e} This map has ${c.toLocaleString('en-US')}.` : e));
}

/* Timed runs on an imported course: solo boards */
const IMPORT_COURSE = { kind: 'course', sizes: [1] } as const satisfies MapDef['timedRuns'];

/* the gravity strength the importer gives a map whose file says gravity */
const IMPORT_GRAVITY = 10;

/* The editor's import link with a gravity hint (/editor?import=<map>&gravity=1): a map whose file says normal opens as
   a gravity map, as if its file said so. Nothing is guessed from the file. */
export function withGravity(r: ImportResult): ImportResult {
  if (r.def.gravity) return r;
  const course = r.def.mode === 'nf' && r.warnings.some((w) => /^only (red|blue) has an end zone/.test(w));
  const def: MapDef = { ...r.def, gravity: IMPORT_GRAVITY, ...(course ? { timedRuns: IMPORT_COURSE } : {}) };
  return { def, warnings: [...r.warnings, 'gravity turned on by the link'], errors: importErrors(def) };
}

/* The import link's rule hints from a map list that states them (the gravity league's sheet; never read from the map
   file): &jumps=<0 to 5, or -1 for no limit> on a gravity map (MapDef.jumps), &pads=instant (MapDef.padInstant). A value
   it doesn't know is left out. */
export interface ImportHints {
  jumps?: string | null;
  pads?: string | null;
}
export function withHints(r: ImportResult, h: ImportHints): ImportResult {
  const n = h.jumps != null && /^-?\d$/.test(h.jumps) ? Number(h.jumps) : NaN;
  const jumps = r.def.gravity && n >= -1 && n <= 5 ? n : undefined;
  const pads = h.pads === 'instant';
  if (jumps === undefined && !pads) return r;
  const def: MapDef = { ...r.def, ...(jumps !== undefined ? { jumps } : {}), ...(pads ? { padInstant: true as const } : {}) };
  const notes = [...(jumps !== undefined ? [`jumps set to ${jumps < 0 ? 'no limit' : jumps} by the link`] : []), ...(pads ? ['instant pads by the link'] : [])];
  return { def, warnings: [...r.warnings, ...notes], errors: importErrors(def) };
}
