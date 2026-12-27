import { ITEM_BY_ID, itemId, type ItemKind } from './store';
import { EMOTE_ART, EMOTE_SLOTS } from './emotes';
import { EGG_EMOTE, EGG_TOSS_ON } from './eggTossLive';
import { SKINS, HORNS, CELEBS, TRAILS, POPS, SPAWNS, SPLATS, type SkinDef } from './unlocksBase';

/* every emote of this copy is open to everyone; the egg is thrown with its own key (eggToss.ts) */
EMOTE_ART[EGG_EMOTE] = { name: 'Egg', text: 'egg' };
export const DEFAULT_EMOTES: string[] = ['gg', 'thumbsup', 'help', 'laugh', 'heart', 'sad', 'eyes', 'clap', EGG_TOSS_ON ? EGG_EMOTE : ''];

/* what a ball wears */
export interface Cosmetics {
  skin: string;
  horn: string;
  celeb: string;
  trail: string;
  pop?: string;
  spawn?: string;
  splat?: string;
  /* the name's color (store.ts NAME_COLORS); none: the label's own */
  color?: string;
  /* the emote on each of the keys 1 to 9, '' for none */
  emotes?: string[];
}

function cleanEmotes(list: unknown): string[] {
  if (!Array.isArray(list)) return [...DEFAULT_EMOTES];
  return Array.from({ length: EMOTE_SLOTS }, (_, i) => (typeof list[i] === 'string' && EMOTE_ART[list[i]] ? list[i] : ''));
}

/* Keeps only what this level has or the player owns; anything else becomes the default. */
export function cleanCosmetics(c: Partial<Cosmetics> | null | undefined, level: number, owned?: Iterable<string> | null): Cosmetics {
  const own = new Set(owned ?? []);
  const pick = (kind: ItemKind, list: SkinDef[], id: string | undefined, fallback: string) => {
    const d = list.find((x) => x.id === id);
    if (d && d.level <= level) return d.id;
    return id && ITEM_BY_ID[itemId(kind, id)] && own.has(itemId(kind, id)) ? id : fallback;
  };
  const out: Cosmetics = {
    skin: pick('skin', SKINS, c?.skin, 'classic'), horn: pick('horn', HORNS, c?.horn, 'toot'), celeb: pick('celeb', CELEBS, c?.celeb, 'confetti'),
    trail: pick('trail', TRAILS, c?.trail, 'none'), pop: pick('pop', POPS, c?.pop, 'classic'), spawn: pick('spawn', SPAWNS, c?.spawn, 'classic'),
    splat: pick('splat', SPLATS, c?.splat, 'classic'), emotes: cleanEmotes(c?.emotes),
  };
  if (c?.color && own.has(itemId('color', c.color))) out.color = c.color;
  return out;
}

/* the game's own texture packs: all open */
export const PACK_LEVEL: Record<string, number> = { arcade: 0, contrast: 0, paper: 0, neon: 0, midnight: 0, turf: 0, circuit: 0 };
/* flairs that come from level alone: none in this copy */
export const LEVEL_FLAIRS: Record<string, number> = {};
export const packUnlocked = (_id: string, _level: number, _owned?: Iterable<string> | null, _plus = false) => true;
