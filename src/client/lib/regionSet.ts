/* Joiner settings' regions (ui/joinerSheet.tsx, lib/joiner.ts re-exports these): the set ticked ([] = All regions), as
   the join sends it (game/joinUrl.ts regions=, one alone as region=). Kept apart from lib/joiner.ts so a unit test
   loads it without the page (scripts/multi-region-test.ts). */
import { REGION_LABEL, type Settings } from './settings';

/* the regions ticked ([] = All regions); an old single Server counts as a set of one */
export function joinerSet(s: Pick<Settings, 'regions' | 'region'>): string[] {
  const set = (s.regions ?? []).filter((r) => REGION_LABEL[r]);
  if (set.length) return set;
  return s.region && s.region !== 'auto' && REGION_LABEL[s.region] ? [s.region] : [];
}
export function placeRegionBody(s: Pick<Settings, 'regions' | 'region' | 'regionHome'>): { regions?: string; home?: true } {
  const set = joinerSet(s);
  return set.length > 1 ? { regions: set.join(',') } : !set.length && s.regionHome ? { home: true } : {};
}
/* the settings patch for a new set (region kept in step for Settings' Server and older code) */
export const joinerPatch = (set: string[], home = false): Partial<Settings> => ({ regions: set, region: set.length === 1 ? set[0] : 'auto', regionHome: !set.length && home });
/* a region's tick in Joiner settings (ui/joinerSheet.tsx): on adds it, off takes it out; none left is All regions ([]) */
export const tickRegion = (set: readonly string[], r: string): string[] => (set.includes(r) ? set.filter((x) => x !== r) : [...set, r]);
