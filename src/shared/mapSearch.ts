/* Map search, one matcher for the Maps page, the lobby's map browser and the server's GET /api/maps?limit=…, so a typed
   query and the Advanced panel find the same maps wherever they run.
     castle          a word in the name, author or description; close spellings count ("catsle", "castl"); a feature or
                     mode word ("portals", "ice", "rally") also finds maps that have it
     "big castle"    that exact phrase
     -castle         leave out maps with that word
     in:name         plain words and phrases look at the name only (in:author: the author only; in:all, the default)
     by:ann          by that author (author:ann too; by:"two words")
     mode:nf         ctf, nf, rally, egg, or gravity
     has:portal      a piece on the map: boost, spike, bomb, powerup, portal, gate, button, ice, mud, ramp, rubber, ...
     size:small      small, medium, large or huge (by playable area)
     quality:60      quality score at least 60
     rating:80       at least 80% of votes are likes (maps with no votes don't count)
     plays:10        played at least 10 times
     made:week       published within the past day, week, month or year (updated:month: changed within)
     is:fav          your favorites
     tag:fast, #fast tagged that (author tags and auto tags, shared/mapTags.ts; several: all of them); a plain word
                     that is one of a map's tags ranks it up
   Sorting isn't part of the query; the page sends it on its own (SORTS below). */
import type { MapDef } from './map';
import { mapTags, tagLabel } from './mapTags';

interface SearchMap {
  name: string;
  author: string;
  description?: string;
  mode?: MapDef['mode'];
  gravity?: number;
  tiles?: string[];
  quality?: number;
  source?: MapDef['source'];
  plays?: number;
  up?: number;
  down?: number;
  myFav?: boolean;
  created?: number;
  updated?: number;
  /* author tags (MapDef.tags); the auto tags come from the rest of the map */
  tags?: string[];
}

/* A map boiled down to what the matcher reads. The server keeps one row of these per published map (map_search). */
interface SearchDoc {
  name: string;
  author: string;
  /* an imported or remixed map's original maker */
  srcAuthor: string;
  description: string;
  mode: string;
  gravity: number;
  /* every tile character on the map, once each */
  chars: string;
  /* playable-ish area: tiles that aren't wall or empty */
  floor: number;
  quality: number;
  /* votes, plays and favorites; missing ones count as none */
  plays?: number;
  up?: number;
  down?: number;
  myFav?: boolean;
  /* ms; updated falls back to created */
  created?: number;
  updated?: number;
  /* author and auto tags (shared/mapTags.ts) */
  tags?: string[];
}

/* has:… names and the tile characters that make them. The first name of each piece is what the Advanced panel writes. */
export const HAS: Record<string, string> = {
  boost: 'omn', boosts: 'omn', spike: '*', spikes: '*', bomb: '@', bombs: '@', powerup: '%', powerups: '%', pup: '%', pups: '%',
  portal: 'p', portals: 'p', gate: 'gkhjUIJK', gates: 'gkhjUIJK', button: 'x', buttons: 'x', ice: 'i', mud: 'u', shock: 'z', water: '?',
  ramp: '<>^vAFZX', ramps: '<>^vAFZX', rubber: '=', team: '()±', speed: '()±', endzone: '[]', goal: '[]', egg: 'e', rally: 'Q',
  neutral: 'Y', cushion: '~', bumper: 'O', bumpers: 'O', conveyor: '8462yfal', conveyors: '8462yfal', door: 'tT', doors: 'tT',
  oneway: 'NSEWHLMC', hole: 'G', blackhole: 'G', whitehole: 'w', checkpoint: 'c', checkpoints: 'c', sticky: '&$',
  buttonwall: 'dD', sand: '§', pit: '°', ballpit: '°',
};
/* the pieces the Advanced panel offers, in its order */
export const HAS_PANEL: [key: string, label: string][] = [
  ['boost', 'Boosts'], ['bomb', 'Bombs'], ['powerup', 'Powerups'], ['portal', 'Portals'], ['gate', 'Gates'], ['button', 'Buttons'],
  ['spike', 'Spikes'], ['ramp', 'Ramps'], ['ice', 'Ice'], ['mud', 'Mud'], ['shock', 'Shock floor'], ['water', 'Water'], ['sand', 'Sand'], ['pit', 'Ball pit'], ['rubber', 'Rubber walls'],
  ['cushion', 'Cushion walls'], ['sticky', 'Sticky walls'], ['bumper', 'Bumpers'], ['conveyor', 'Conveyors'], ['door', 'Timed doors'],
  ['buttonwall', 'Button walls'], ['oneway', 'One-way walls'], ['hole', 'Black holes'], ['whitehole', 'White holes'], ['team', 'Team tiles'],
  ['endzone', 'End zones'], ['checkpoint', 'Checkpoints'],
];
export const SIZES: Record<string, [number, number]> = { small: [0, 500], medium: [500, 1000], large: [1000, 1800], huge: [1800, Infinity] };
const SEARCH_MODES: [key: string, label: string][] = [['ctf', 'Capture the flag'], ['nf', 'Neutral flag'], ['rally', 'Rally'], ['egg', 'Eggball'], ['gravity', 'Gravity'], ['race', 'Race'], ['hang', 'Hangout'], ['infect', 'Infection'], ['trails', 'Light trails'], ['knock', 'Knockout'], ['disc', 'Frisbee'], ['mini', 'Mini-games']];
const DAY = 864e5;
export const WITHIN: Record<string, number> = { day: DAY, week: 7 * DAY, month: 30 * DAY, year: 365 * DAY };
type Scope = 'all' | 'name' | 'author';

export interface ParsedQuery {
  words: string[];
  phrases: string[];
  not: string[];
  by: string[];
  mode: string | null;
  has: string[];
  size: string | null;
  quality: number | null;
  scope: Scope;
  rating: number | null;
  plays: number | null;
  made: string | null;
  updated: string | null;
  fav: boolean;
  tags: string[];
}

const OPS = ['by', 'author', 'mode', 'has', 'size', 'quality', 'in', 'rating', 'plays', 'made', 'updated', 'is', 'tag'] as const;
type Op = (typeof OPS)[number];
const isOp = (s: string): s is Op => (OPS as readonly string[]).includes(s);
const num = (v: string) => Number(v.replace(/[^\d.]/g, '')) || null;

/* a query split into its pieces, as typed: an operator (key:value), a phrase, a left-out word or a plain word */
interface Token { raw: string; key?: Op; value?: string; phrase?: string; not?: boolean }
function tokenize(q: string): Token[] {
  const out: Token[] = [];
  const re = /(-?)"([^"]*)"?|([a-zA-Z]+):"([^"]*)"?|(\S+)/g;
  for (let m: RegExpExecArray | null; (m = re.exec(q)); ) {
    if (m[2] !== undefined) out.push({ raw: m[0], phrase: m[2].trim().toLowerCase(), not: !!m[1] });
    else if (m[3] !== undefined && isOp(m[3].toLowerCase())) out.push({ raw: m[0], key: m[3].toLowerCase() as Op, value: m[4].trim().toLowerCase() });
    else if (m[3] !== undefined) out.push({ raw: m[0] });
    else {
      const f = /^([a-zA-Z]+):(.+)$/.exec(m[5]);
      const h = /^#([a-zA-Z0-9][a-zA-Z0-9_-]*)$/.exec(m[5]);
      if (f && isOp(f[1].toLowerCase())) out.push({ raw: m[0], key: f[1].toLowerCase() as Op, value: f[2].toLowerCase() });
      else if (h) out.push({ raw: m[0], key: 'tag', value: h[1].toLowerCase().replace(/_/g, '-') });
      else out.push({ raw: m[0] });
    }
  }
  return out;
}

export function parseQuery(q: string): ParsedQuery {
  const out: ParsedQuery = { words: [], phrases: [], not: [], by: [], mode: null, has: [], size: null, quality: null, scope: 'all', rating: null, plays: null, made: null, updated: null, fav: false, tags: [] };
  for (const t of tokenize(q)) {
    if (t.phrase !== undefined) {
      if (t.phrase) (t.not ? out.not : out.phrases).push(t.phrase);
      continue;
    }
    const v = t.value;
    if (t.key && v) {
      if (t.key === 'by' || t.key === 'author') out.by.push(v);
      else if (t.key === 'mode') out.mode = v;
      else if (t.key === 'has') out.has.push(v);
      else if (t.key === 'size') out.size = v;
      else if (t.key === 'quality') out.quality = num(v);
      else if (t.key === 'in') out.scope = v === 'name' || v === 'author' ? v : 'all';
      else if (t.key === 'rating') out.rating = num(v);
      else if (t.key === 'plays') out.plays = num(v);
      else if (t.key === 'made') out.made = v;
      else if (t.key === 'updated') out.updated = v;
      else if (t.key === 'is') out.fav ||= /^fav/.test(v);
      else if (t.key === 'tag') out.tags.push(v.replace(/\s+/g, '-'));
      continue;
    }
    const tok = t.raw.toLowerCase();
    if (tok.startsWith('-') && tok.length > 1) out.not.push(tok.slice(1));
    else out.words.push(tok);
  }
  return out;
}

/* whether a query has anything to rank by (words or phrases), so "Best match" means something */
export const hasText = (q: string | ParsedQuery) => {
  const p = typeof q === 'string' ? parseQuery(q) : q;
  return p.words.length + p.phrases.length > 0;
};

/* ---- editing a query from the Advanced panel: it writes the same operators people type ---- */

const fmt = (key: string, value: string) => `${key}:${/\s/.test(value) ? `"${value}"` : value}`;
const join = (ts: { raw: string }[]) => ts.map((t) => t.raw).join(' ');
const sameKey = (a: string | undefined, key: string) => a === key || (key === 'by' && a === 'author');

/* the value of a one-value operator ('' when unset) */
export const getFilter = (q: string, key: Op) => {
  const ts = tokenize(q).filter((t) => sameKey(t.key, key));
  return ts.length ? ts[ts.length - 1].value ?? '' : '';
};
export const getFilters = (q: string, key: Op) => tokenize(q).filter((t) => sameKey(t.key, key)).map((t) => t.value ?? '');
/* sets (or with '' removes) a one-value operator; the rest of the query stays as typed */
export function setFilter(q: string, key: Op, value: string) {
  const ts = tokenize(q).filter((t) => !sameKey(t.key, key));
  const v = value.trim().toLowerCase();
  if (v) ts.push({ raw: fmt(key, v) });
  return join(ts);
}
/* adds or removes one value of a many-value operator (has:) */
export function toggleFilter(q: string, key: Op, value: string) {
  const ts = tokenize(q);
  const canon = (v: string) => (key === 'has' ? HAS[v] ?? v : v);
  const at = ts.filter((t) => sameKey(t.key, key) && canon(t.value ?? '') === canon(value));
  return at.length ? join(ts.filter((t) => !at.includes(t))) : join([...ts, { raw: fmt(key, value) }]);
}
export const removeToken = (q: string, raw: string) => {
  const ts = tokenize(q);
  const i = ts.findIndex((t) => t.raw === raw);
  return i < 0 ? q : join(ts.filter((_, j) => j !== i));
};
/* the active filters, as chips: every operator but in: (the scope has its own control) */
export const filterTokens = (q: string) => tokenize(q).filter((t) => t.key && t.key !== 'in' && t.value);
/* drops every filter, keeping the words and the scope */
export const clearFilters = (q: string) => join(tokenize(q).filter((t) => !t.key || t.key === 'in'));

const HAS_LABEL = Object.fromEntries(Object.entries(HAS).map(([k, set]) => [k, HAS_PANEL.find(([p]) => HAS[p] === set)?.[1] ?? k]));
const WITHIN_LABEL: Record<string, string> = { day: 'past day', week: 'past week', month: 'past month', year: 'past year' };
export function chipLabel(t: Token): string {
  const v = t.value ?? '';
  switch (t.key) {
    case 'by': case 'author': return `By ${v}`;
    case 'mode': return SEARCH_MODES.find(([k]) => k === v)?.[1] ?? `Mode ${v}`;
    case 'has': return HAS_LABEL[v] ?? `Has ${v}`;
    case 'size': return `${v[0]?.toUpperCase() ?? ''}${v.slice(1)}`;
    case 'quality': return `Quality ${num(v) ?? v}+`;
    case 'rating': return `${num(v) ?? v}%+ liked`;
    case 'plays': return `${num(v) ?? v}+ plays`;
    case 'made': return `Made ${WITHIN_LABEL[v] ?? v}`;
    case 'updated': return `Updated ${WITHIN_LABEL[v] ?? v}`;
    case 'is': return /^fav/.test(v) ? 'Favorites' : `Is ${v}`;
    case 'tag': return `#${tagLabel(v)}`;
    default: return t.raw;
  }
}

/* ---- sorting: the server sorts; these are the choices and which way each one runs ---- */

export const SORT_LABEL: Record<string, string> = {
  match: 'Best match', hot: 'Hot', trending: 'Trending', hotnew: 'Hot new', top: 'Top rated', likes: 'Most liked', ratio: 'Like ratio', plays: 'Most played', playsweek: 'Most played this week',
  favs: 'Most favorited', new: 'New', updated: 'Recently updated', name: 'Name', size: 'Size', rotation: 'In rotation', picks: 'Picks',
};
/* the sorts that can run either way, their usual way first, and what each way is called */
export const SORT_DIRS: Record<string, { def: 'asc' | 'desc'; desc: string; asc: string }> = {
  new: { def: 'desc', desc: 'Newest first', asc: 'Oldest first' },
  updated: { def: 'desc', desc: 'Newest first', asc: 'Oldest first' },
  name: { def: 'asc', asc: 'A to Z', desc: 'Z to A' },
  playsweek: { def: 'desc', desc: 'Most first', asc: 'Fewest first' },
  size: { def: 'asc', asc: 'Smallest first', desc: 'Largest first' },
  top: { def: 'desc', desc: 'Highest first', asc: 'Lowest first' },
  plays: { def: 'desc', desc: 'Most first', asc: 'Fewest first' },
  likes: { def: 'desc', desc: 'Most first', asc: 'Fewest first' },
  favs: { def: 'desc', desc: 'Most first', asc: 'Fewest first' },
};
/* sorts the server adds to mapRank.ts's ones */
export const EXTRA_SORTS = ['match', 'updated', 'name', 'size'] as const;

/* ---- matching ---- */

/* how far apart two short words are (letters added, dropped, changed or swapped) */
function dist(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let best = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      best = Math.min(best, d[i][j]);
    }
    if (best > max) return max + 1;
  }
  return d[a.length][b.length];
}

/* how well one query word matches a text's words: 3 whole word, 2 start of a word, 1 a close spelling, 0 none */
function wordScore(w: string, tokens: string[], text: string) {
  let s = 0;
  for (const t of tokens) {
    if (t === w) return 3;
    if (t.startsWith(w)) s = Math.max(s, 2);
    else if (w.length >= 4) {
      const max = w.length >= 7 ? 2 : 1;
      if (dist(w, t.slice(0, w.length + max), max) <= max || dist(w, t, max) <= max) s = Math.max(s, 1);
    }
  }
  if (!s && w.length >= 3 && text.includes(w)) s = 2;
  return s;
}

const tokensOf = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/* the playable-ish area: tiles that aren't wall or empty */
export function floorOf(tiles: string[]) {
  let n = 0;
  for (const r of tiles) for (const c of r) if (c !== '#' && c !== ' ' && !'1379'.includes(c)) n++;
  return n;
}
export const charsOf = (tiles: string[]) => [...new Set(tiles.join(''))].join('');

const docs = new WeakMap<object, { name: string; description?: string; tags?: string[]; doc: SearchDoc }>();
/* a map's search doc; the tile scan is kept per tiles array (admin edits to built-in maps swap it) */
function docOf(m: SearchMap): SearchDoc {
  const tiles = m.tiles ?? [];
  const hit = m.tiles ? docs.get(m.tiles) : undefined;
  const base = hit && hit.name === m.name && hit.description === m.description && (hit.tags ?? []).join() === (m.tags ?? []).join() ? hit.doc : null;
  const doc: SearchDoc = {
    name: m.name, author: m.author ?? '', srcAuthor: m.source?.author ?? '', description: m.description ?? '',
    mode: m.mode ?? 'ctf', gravity: m.gravity ?? 0,
    chars: base?.chars ?? charsOf(tiles), floor: base?.floor ?? floorOf(tiles),
    quality: m.quality ?? 0, plays: m.plays, up: m.up, down: m.down, myFav: m.myFav, created: m.created, updated: m.updated,
    /* (a built-in or full map: its auto tags too) */
    tags: base?.tags ?? (m.tiles ? mapTags(m as unknown as MapDef) : m.tags ?? []),
  };
  if (m.tiles && !base) docs.set(m.tiles, { name: m.name, description: m.description, tags: m.tags, doc });
  return doc;
}

/* null: not a match; else how good (higher first) */
function matchDoc(d: SearchDoc, q: ParsedQuery, now = Date.now()): number | null {
  const name = d.name.toLowerCase();
  const author = `${d.author} ${d.srcAuthor}`.toLowerCase();
  const all = `${d.name} ${d.author} ${d.srcAuthor} ${d.description}`.toLowerCase();
  /* in:name and in:author narrow where plain words and phrases look */
  const text = q.scope === 'name' ? name : q.scope === 'author' ? author : all;
  const nameTok = tokensOf(name), textTok = tokensOf(text);
  for (const ph of q.phrases) if (!text.includes(ph)) return null;
  for (const n of q.not) if (all.includes(n)) return null;
  for (const b of q.by) if (!author.includes(b) && !tokensOf(author).some((t) => b.length >= 4 && dist(b, t, 1) <= 1)) return null;
  const queue = d.gravity ? 'gravity' : d.mode;
  if (q.mode && !(q.mode === queue || (q.mode === 'gravity' ? !!d.gravity : q.mode === d.mode))) return null;
  for (const h of q.has) {
    const set = HAS[h];
    if (!set || ![...set].some((c) => d.chars.includes(c))) return null;
  }
  if (q.size) {
    const range = SIZES[q.size];
    if (!range || d.floor < range[0] || d.floor >= range[1]) return null;
  }
  if (q.quality !== null && d.quality < q.quality) return null;
  if (q.plays !== null && (d.plays ?? 0) < q.plays) return null;
  if (q.rating !== null) {
    const n = (d.up ?? 0) + (d.down ?? 0);
    if (!n || ((d.up ?? 0) * 100) / n < q.rating) return null;
  }
  if (q.made) {
    const w = WITHIN[q.made];
    if (!w || (d.created ?? 0) < now - w) return null;
  }
  if (q.updated) {
    const w = WITHIN[q.updated];
    if (!w || (d.updated ?? d.created ?? 0) < now - w) return null;
  }
  if (q.fav && !d.myFav) return null;
  const tags = d.tags ?? [];
  for (const t of q.tags) if (!tags.includes(t)) return null;
  let score = q.phrases.length * 4;
  for (const w of q.words) {
    /* the name counts double; a piece or mode word ("portals", "rally") finds maps that have it, weakly */
    let s = Math.max(wordScore(w, nameTok, name) * 2, wordScore(w, textTok, text));
    /* one of the map's tags: as good as a word at the start of the name */
    if (q.scope === 'all' && tags.includes(w)) s = Math.max(s, 4);
    if (!s && q.scope === 'all' && (HAS[w] ? [...HAS[w]].some((c) => d.chars.includes(c)) : w === queue || (w === 'ctf' && d.mode === 'ctf'))) s = 1;
    if (!s) return null;
    score += s;
  }
  if (q.phrases.some((ph) => name.includes(ph))) score += 4;
  return score;
}

const matchMap = (m: SearchMap, q: ParsedQuery, now?: number) => matchDoc(docOf(m), q, now);

/* filter and rank on the client (a list's maps): best match first, ties keep their order */
export function searchMaps<T extends SearchMap>(list: T[], query: string): T[] {
  if (!query.trim()) return list;
  const q = parseQuery(query.trim());
  const now = Date.now();
  const scored: [T, number, number][] = [];
  list.forEach((m, i) => {
    const s = matchMap(m, q, now);
    if (s !== null) scored.push([m, s, i]);
  });
  if (hasText(q)) scored.sort((a, b) => b[1] - a[1] || a[2] - b[2]);
  return scored.map(([m]) => m);
}
