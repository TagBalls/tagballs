/* The looks an account can own. The running game's looks, their names, prices and pictures are not part of this copy:
   a few plain ones made for it stand here, so that the code around them works. Add your own the same way: a row here
   or in unlocksBase.ts, and its drawing in client/game/plainLooks.ts. */
type Rarity = 'common' | 'rare' | 'epic' | 'legendary' | 'mythic';
export type ItemKind = 'skin' | 'trail' | 'celeb' | 'flair' | 'color' | 'horn' | 'pop' | 'spawn' | 'emote' | 'pack' | 'splat';

export interface StoreItem {
  id: string;
  kind: ItemKind;
  key: string;
  name: string;
  rarity: Rarity;
}

/* colors for the name over a ball: `hex` on dark floors, `ink` on light ones */
interface NameColor {
  key: string;
  hex: string;
  ink: string;
  cycle?: string[];
  inks?: string[];
  period?: number;
}
const NAME_COLORS: NameColor[] = [
  { key: 'green', hex: '#a6e8a6', ink: '#1f6b1f' },
  { key: 'yellow', hex: '#f2e08a', ink: '#6f5c00' },
  { key: 'violet', hex: '#cdb8f5', ink: '#5a36a8' },
];
export const NAME_COLOR_BY_KEY: Record<string, NameColor> = Object.fromEntries(NAME_COLORS.map((c) => [c.key, c]));

export const itemId = (kind: ItemKind, key: string) => `${kind}.${key}`;
const CATALOG: StoreItem[] = NAME_COLORS.map((c) => ({ id: itemId('color', c.key), kind: 'color', key: c.key, name: c.key[0].toUpperCase() + c.key.slice(1), rarity: 'common' }));
export const ITEM_BY_ID: Record<string, StoreItem> = Object.fromEntries(CATALOG.map((i) => [i.id, i]));

/* what a clip is played with for a horn: which clip, how fast, and when it starts */
interface HornMix {
  clip: string;
  rate: number;
  at: number;
}
export const STORE_HORN_MIX: Record<string, HornMix[]> = {};
