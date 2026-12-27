import type { TpPack } from './tpPacks';

const TP_PACK_RANK: readonly string[] = [
  'Classic', "Muscle's Cup Gradients", 'Sniper Pack', 'Coral Light', "Muscle's Cup OG", 'Coral', 'MTBad', 'Flat', 'MLTP Live',
  '24K', 'Precision Dark', 'Plique', 'Plumb', 'Sparkle', 'CamsPP Old', 'Isometric', 'CamsPP Dark', 'Classique', 'CMYK',
  'Electric', 'CamsPP Light', 'Sketch+', 'Brioche Light', 'Sharp', 'PastelPro', 'Element+', 'nom', 'Mural', 'Supreme',
  'Circlejerk', 'Starlight', 'TerminalPX', 'Turbo', 'Crystal', 'Granata', 'Brioche Extra Light', 'Bold', 'Celeste',
  'Next Classic', 'Mumbo', 'Brioche Deluxe', 'Flat (Bug)', 'Funko', 'Maxima', 'Jello', 'Wave', 'Chip', 'Softpaint',
  'Blacklight', 'Yin & Yang', 'Return', 'Grace', 'Afloat', 'Spongepack', 'Twine', 'Ancient Gems', 'Bowling',
  'Supreme Shine', 'Xmas', 'Purple',
];

export type TpSort = 'popular' | 'name' | 'author';
export const TP_SORTS: readonly TpSort[] = ['popular', 'name', 'author'];
export const TP_SORT_LABEL: Record<TpSort, string> = { popular: 'Popular', name: 'Name', author: 'Author' };

/* a name as the match sees it: lower case, accents and everything but letters and digits dropped */
const tpNameKey = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');
const RANK_OF = new Map(TP_PACK_RANK.map((n, i) => [tpNameKey(n), i] as const));

/* the packs in the chosen order (a new array). popular: by rank, unranked after in their given order; name and author:
   case-insensitive, ties by that same popular order */
export function sortTpPacks(packs: readonly TpPack[], by: TpSort = 'popular'): TpPack[] {
  const pop = new Map(packs.map((p, i) => [p.id, RANK_OF.get(tpNameKey(p.name)) ?? TP_PACK_RANK.length + i] as const));
  const byPop = (a: TpPack, b: TpPack) => pop.get(a.id)! - pop.get(b.id)!;
  if (by === 'popular') return [...packs].sort(byPop);
  const key = (p: TpPack) => (by === 'name' ? p.name : p.author);
  return [...packs].sort((a, b) => key(a).localeCompare(key(b), 'en', { sensitivity: 'base' }) || byPop(a, b));
}

