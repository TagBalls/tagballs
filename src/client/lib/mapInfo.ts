/* What a map has, in a few words, for map pickers: its size and the things on it worth knowing before you play. */
import type { MapDef } from '../../shared/map';
import { withEditors } from '../../shared/mapCredit';

interface MapInfo {
  w: number;
  h: number;
  /* e.g. "Small", "Medium", "Large" by playable area */
  size: string;
  /* short labels, most notable first: "4 boosts", "Bomb", "Gates", "Ramps", "Ice" */
  features: string[];
}

/* the size word alone, from the floor tiles (as mapInfo counts them), kept per map object: a page of cards counts each once */
const sizes = new WeakMap<object, string>();
export function sizeWord(def: Pick<MapDef, 'tiles'>): string {
  let s = sizes.get(def);
  if (s === undefined) {
    let floor = 0;
    for (const row of def.tiles) for (const c of row) if (c !== '#' && c !== ' ' && c !== '=' && c !== '~' && c !== '&' && c !== '$') floor++;
    s = floor < 500 ? 'Small' : floor < 1000 ? 'Medium' : 'Large';
    sizes.set(def, s);
  }
  return s;
}

export function mapInfo(def: MapDef): MapInfo {
  const h = def.tiles.length, w = Math.max(...def.tiles.map((r) => r.length));
  const n: Record<string, number> = {};
  let floor = 0;
  for (const row of def.tiles) {
    for (const c of row) {
      n[c] = (n[c] ?? 0) + 1;
      if (c !== '#' && c !== ' ' && c !== '=' && c !== '~' && c !== '&' && c !== '$') floor++;
    }
  }
  const count = (...cs: string[]) => cs.reduce((a, c) => a + (n[c] ?? 0), 0);
  const plural = (k: number, one: string, many = `${one}s`) => (k === 1 ? `1 ${one}` : `${k} ${many}`);
  const f: string[] = [];
  const boosts = count('o', 'm', 'n');
  if (boosts) f.push(plural(boosts, 'boost'));
  const bombs = count('@');
  if (bombs) f.push(plural(bombs, 'bomb'));
  const pu = count('%');
  if (pu) f.push(plural(pu, 'powerup'));
  if (count('g', 'k', 'h', 'j')) f.push('Gates');
  if (count('p')) f.push('Portals');
  if (count('>', '<', '^', 'v', 'A', 'F', 'Z', 'X')) f.push('Ramps');
  if (count('=')) f.push('Rubber walls');
  if (count('~')) f.push('Cushion walls');
  if (count('&', '$')) f.push('Sticky walls');
  if (count('N', 'S', 'E', 'W', 'H', 'L', 'M', 'C')) f.push('One-way walls');
  if (count('t', 'T')) f.push('Timed doors');
  if (count('8', '4', '6', '2', 'f', 'y', 'l', 'a')) f.push('Conveyors');
  const bumpers = count('O');
  if (bumpers) f.push(plural(bumpers, 'bumper'));
  if (count('c') && def.gravity) f.push('Checkpoints');
  const holes = count('G');
  if (holes) f.push(plural(holes, 'black hole'));
  const whites = count('w');
  if (whites) f.push(plural(whites, 'white hole'));
  if (count('i')) f.push('Ice');
  if (count('u')) f.push('Mud');
  if (count('z')) f.push('Shock floor');
  if (count('?')) f.push('Water');
  if (count('§')) f.push('Sand');
  if (count('°')) f.push('Ball pit');
  if (count('(', ')', '±')) f.push('Team tiles');
  const spikes = count('*');
  if (spikes) f.push(plural(spikes, 'spike'));
  if (def.gravity) f.push('Gravity');
  return { w, h, size: floor < 500 ? 'Small' : floor < 1000 ? 'Medium' : 'Large', features: f };
}

/* Who to credit for a map. Imported maps credit whoever made them first, then who brought them in; remixes credit the
   remixer and name what they remixed; everything else is its author's. */
interface MapCredit {
  /* the maker ('' when unknown) */
  by: string;
  /* imported: who brought it here (an account name, or "TagBalls" for maps that come with the game) */
  importedBy?: string;
  /* a remix: the map it started from and its maker */
  remixOf?: string;
  /* published with "Give credit to someone else" (source.from 'Credit'): importedBy reads "posted by" */
  credited?: boolean;
  /* its credited co-editors, short: "with Bo +2" (server/coEditors.ts; lists and rooms send them as `editors`) */
  with?: string;
}
/* a map as lists and rooms send it, with its credited co-editors */
type Credited = Pick<MapDef, 'id' | 'author' | 'source'> & { editors?: string[] };
export function mapCredit(def: Credited): MapCredit {
  const src = def.source;
  const author = def.author && def.author !== 'TagBalls' ? def.author : '';
  const w = withEditors(def.editors);
  const co = w ? { with: w } : {};
  if (!src) return { by: author, ...co };
  if (src.from.startsWith('Remix of')) return { by: author, remixOf: `${src.from.slice(9)}${src.author && src.author !== def.author ? ` by ${src.author}` : ''}`, ...co };
  const original = src.author && src.author !== 'unknown' ? src.author : '';
  const importer = def.id.startsWith('u-') ? def.author : 'TagBalls';
  return { by: original, importedBy: importer && importer !== original ? importer : undefined, ...(src.from === 'Credit' ? { credited: true } : {}), ...co };
}
/* the maker with their co-editors: "Ann with Bo +2" (the publisher's, when it's an import) */
export function makerLine(def: Credited) {
  const c = mapCredit(def);
  return [c.by, !c.importedBy ? c.with : ''].filter(Boolean).join(' ');
}
/* a map's collaborators after its credit line: "with Ann", "with Ann and Bo", "with Ann, Bo and Cy" (mapShares.ts) */
export function withLine(names: string[]) {
  if (!names.length) return '';
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `with ${list}`;
}
/* the same as one line: "by bad · imported by Van", "by Ann with Bo +2" */
export function creditLine(def: Credited) {
  const c = mapCredit(def);
  const w = c.with ? ` ${c.with}` : '';
  return [c.by ? `by ${c.by}${c.importedBy ? '' : w}` : '', c.importedBy ? `${c.credited ? 'posted' : 'imported'} by ${c.importedBy}${w}` : '', c.remixOf ? `remix of ${c.remixOf}` : ''].filter(Boolean).join(' · ');
}
