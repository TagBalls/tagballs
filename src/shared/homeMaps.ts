
export const HOME_MAPS_SHOWN = 3;
const HOME_MAP_TIERS = ['week', 'month', 'all', 'picks', 'builtin'] as const;
export type HomeMapTier = (typeof HOME_MAP_TIERS)[number];

/* GET /api/home/maps: the tier shown and its maps (map cards, server/mapSearch.ts cards; `recent` on the month's) */
export interface HomeMaps<M = unknown> {
  tier: HomeMapTier;
  maps: M[];
  at: number;
}

/* The first tier with a full row; the built-in maps when none has (whatever they have). `get` is asked in order and
   only as far as needed (each is a query). */
export function pickHomeMaps<M>(get: (t: HomeMapTier) => M[], shown = HOME_MAPS_SHOWN): { tier: HomeMapTier; maps: M[] } {
  for (const tier of HOME_MAP_TIERS) {
    const maps = get(tier).slice(0, shown);
    if (maps.length >= shown || tier === 'builtin') return { tier, maps };
  }
  /* (unreachable: builtin returns) */
  return { tier: 'builtin', maps: [] };
}
