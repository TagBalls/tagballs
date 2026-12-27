import type { MapDef } from './map';
import { blockedText } from './slurs';

export const TAG_PICKS = 8;
export const TAG_CUSTOM = 3;
const TAG_TEXT = 3;
const CUSTOM_TAG_RE = /^[a-z0-9](?:[a-z0-9-]{0,18}[a-z0-9])?$/;

/* the curated author tags, in the editor's order */
export const TAGS: [id: string, label: string][] = [
  ['fast', 'Fast'], ['technical', 'Technical'], ['chaotic', 'Chaotic'], ['team-play', 'Team play'], ['1v1', '1v1'],
  ['small', 'Small'], ['big', 'Big'], ['gravity', 'Gravity'], ['parkour', 'Parkour'], ['puzzle', 'Puzzle'], ['race', 'Race'],
  ['mini-game', 'Mini-game'], ['troll-free', 'Troll-free'], ['beginner', 'Beginner'], ['competitive', 'Competitive'],
  ['fun', 'Fun'], ['art', 'Art'], ['symmetric', 'Symmetric'], ['asymmetric', 'Asymmetric'], ['maze', 'Maze'], ['open', 'Open'],
  ['defense', 'Defense'], ['offense', 'Offense'], ['powerups', 'Powerups'], ['chill', 'Chill'], ['remake', 'Remake'],
];
const TAG_SET = new Set(TAGS.map(([id]) => id));
export const isCuratedTag = (t: string) => TAG_SET.has(t);

/* the auto tags' labels (the rest show as written) */
const AUTO_LABEL: Record<string, string> = {
  ctf: 'Capture the flag', nf: 'Neutral flag', rally: 'Rally', egg: 'Eggball', race: 'Race', hang: 'Hangout', infect: 'Infection',
  trails: 'Light trails', disc: 'Frisbee', mini: 'Mini-game', 'top-down': 'Top-down', gravity: 'Gravity',
  small: 'Small', medium: 'Medium', large: 'Large', huge: 'Huge', layers: 'Layers',
  sand: 'Sand', 'ball-pit': 'Ball pit', water: 'Water', hazards: 'Hazards', contraptions: 'Contraptions', crates: 'Crates',
  tracks: 'Tracks', bands: 'Bands', sticky: 'Sticky walls', portals: 'Portals', boosts: 'Boosts', nimble: 'Nimble',
  knock: 'Knockout', 'map-art': 'Map art', abilities: 'Abilities', ice: 'Ice', ramps: 'Ramps', 'hold-time': 'Hold time', scripted: 'Scripted',
};
const CURATED_LABEL = Object.fromEntries(TAGS);
export const tagLabel = (t: string) => CURATED_LABEL[t] ?? AUTO_LABEL[t] ?? t;

/* Author tags cleaned: curated ones (up to TAG_PICKS) and custom ones (up to TAG_CUSTOM), lowercase, no repeats.
   error: what's wrong with what was sent (the publish path refuses it); tags: what's kept. */
export function cleanTags(input: unknown): { tags: string[]; error?: string } {
  if (input === undefined || input === null) return { tags: [] };
  if (!Array.isArray(input)) return { tags: [], error: 'Tags must be a list.' };
  const picks: string[] = [], custom: string[] = [];
  let error: string | undefined;
  for (const raw of input) {
    if (typeof raw !== 'string') { error ??= 'Tags must be words.'; continue; }
    const t = raw.trim().toLowerCase().replace(/\s+/g, '-');
    if (!t || picks.includes(t) || custom.includes(t)) continue;
    if (isCuratedTag(t)) {
      if (picks.length >= TAG_PICKS) { error ??= `Pick up to ${TAG_PICKS} tags.`; continue; }
      picks.push(t);
      continue;
    }
    if (!CUSTOM_TAG_RE.test(t)) { error ??= 'Custom tags are 2 to 20 letters, numbers or dashes.'; continue; }
    if (t.length < 2) { error ??= 'Custom tags are 2 to 20 letters, numbers or dashes.'; continue; }
    if (blockedText(t) || blockedText(t.replace(/-/g, ' '))) { error ??= 'A tag has words that can’t be used.'; continue; }
    if (custom.length >= TAG_CUSTOM) { error ??= `Up to ${TAG_CUSTOM} custom tags.`; continue; }
    custom.push(t);
  }
  return { tags: [...picks, ...custom], ...(error ? { error } : {}) };
}

/* tile characters for the features read from the tiles */
const HAZARD_CHARS = '¦¨¤¬÷£¢¥';
const HAZARD_OBJS = new Set(['laser', 'trap', 'saw', 'crusher', 'platform', 'mfloor']);
/* by playable area, the same steps as search's size: (shared/mapSearch.ts SIZES) */
const SIZE_STEPS: [string, number][] = [['small', 500], ['medium', 1000], ['large', 1800], ['huge', Infinity]];

type TagDef = Pick<MapDef, 'mode' | 'gravity' | 'tiles'> & Partial<Pick<MapDef, 'name' | 'description' | 'layers' | 'objects' | 'contraptions' | 'tracks' | 'traps' | 'wallMat' | 'drawn' | 'gravityStyle' | 'art' | 'abilities' | 'holdWin' | 'tags' | 'script'>>;

/* the auto tags of a map (mode first, then gravity or top-down, size, then features in AUTO_LABEL order) */
export function autoTags(def: TagDef): string[] {
  const tiles = Array.isArray(def.tiles) ? def.tiles : [];
  const all = [tiles, ...(def.layers ?? []).map((l) => (Array.isArray(l?.tiles) ? l.tiles : []))].flat().join('');
  const has = (cs: string) => [...cs].some((c) => all.includes(c));
  let floor = 0;
  for (const c of tiles.join('')) if (c !== '#' && c !== ' ' && !'1379'.includes(c)) floor++;
  const objs = Array.isArray(def.objects) ? def.objects : [];
  const objKind = (k: string) => objs.some((o) => o?.kind === k);
  const cts = Array.isArray(def.contraptions) ? def.contraptions : [];
  const out: string[] = [def.mode ?? 'ctf', def.gravity ? 'gravity' : 'top-down', SIZE_STEPS.find(([, max]) => floor < max)![0]];
  const add = (t: string, on: unknown) => { if (on) out.push(t); };
  add('layers', def.layers?.length);
  add('sand', has('§'));
  add('ball-pit', has('°'));
  add('water', has('?') || objKind('water'));
  add('hazards', has(HAZARD_CHARS) || objs.some((o) => HAZARD_OBJS.has(o?.kind)));
  add('contraptions', cts.some((c) => c?.kind !== 'crate'));
  add('crates', cts.some((c) => c?.kind === 'crate') || objs.some((o) => o?.kind === 'anvil' || (o?.kind === 'block' && !!o.params?.mov)) || (Array.isArray(def.drawn) && def.drawn.some((n) => !!(n as { mov?: number })?.mov)));
  add('tracks', Array.isArray(def.tracks) && def.tracks.length);
  add('bands', objKind('band'));
  add('sticky', has('&$') || (!!def.wallMat && Object.values(def.wallMat).some((m) => m === 'sticky' || m === 'slick')));
  add('portals', has('p') || objKind('portal'));
  add('boosts', has('omn') || objKind('boost'));
  add('ice', has('i'));
  add('ramps', has('<>^vAFZX'));
  add('nimble', def.gravityStyle === 'nimble');
  add('map-art', def.art?.layers?.length);
  add('abilities', def.abilities?.set);
  add('hold-time', def.holdWin);
  /* a map script (shared/mapScript.ts) */
  add('scripted', typeof def.script === 'string' && def.script.trim());
  return [...new Set(out)];
}

/* a #word as a tag: lowercase, accents dropped, _ as -, trailing dashes off; '' when it isn't one (too short or long,
   another script, a slur) */
export function hashTag(word: string): string {
  const t = word.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/_/g, '-').replace(/-+$/, '');
  if (!CUSTOM_TAG_RE.test(t) || t.length < 2) return '';
  return blockedText(t) || blockedText(t.replace(/-/g, ' ')) ? '' : t;
}
/* the #words of a map's name, then its description: at most TAG_TEXT that the author tags don't already have. A # starts
   a tag only after a space, the start or ( [ , so C#, page#2 and ## are left alone; the tag runs to the first character
   that can't be in one (#fast! and #fast, are fast) */
const HASH_RE = /(^|[\s(\[,;])#([\p{L}\p{N}_-]+)/gu;
export function textTags(def: { name?: unknown; description?: unknown; tags?: unknown }, have: readonly string[] = cleanTags(def.tags).tags): string[] {
  const out: string[] = [];
  for (const text of [def.name, def.description]) {
    if (typeof text !== 'string' || !text.includes('#')) continue;
    for (const m of text.slice(0, 2000).matchAll(HASH_RE)) {
      if (!/^[A-Za-z0-9\u00C0-\u024F_-]+$/.test(m[2])) continue;
      const t = hashTag(m[2]);
      if (t && !have.includes(t) && !out.includes(t)) out.push(t);
      if (out.length >= TAG_TEXT) return out;
    }
  }
  return out;
}

/* every tag of a map: its author tags, its text tags, then its auto tags */
export const mapTags = (def: TagDef): string[] => {
  const own = cleanTags(def.tags).tags;
  return [...new Set([...own, ...textTags(def, own), ...autoTags(def)])];
};
/* a map's own tags (author, then text): shown first, as the most specific */
export const ownTags = (def: { name?: unknown; description?: unknown; tags?: unknown }): string[] => {
  const own = cleanTags(def.tags).tags;
  return [...own, ...textTags(def, own)];
};
