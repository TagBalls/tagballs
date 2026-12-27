/* A region as a link names it (lib/playLink.ts for /play, pages/BotGame.tsx for /bots): its key, its name, its
   server's city, or a common short form; case, spaces, dashes, dots and underscores never matter (`oc`, `OCE`,
   `Oceania`, ` sydney `). 'auto' (auto, nearest, any) is none: the visitor's Server setting. null: no such region. */
import { DEDICATED_CITY, STATUS_REGION_LABEL } from '../../shared/status';

const norm = (v: string) => v.toLowerCase().replace(/[\s_.'’-]+/g, '');
const REGION_ALIAS: Record<string, string> = {
  eu: 'weur', ams: 'weur', usw: 'wnam', west: 'wnam', la: 'wnam', use: 'enam', east: 'enam', ny: 'enam', nyc: 'enam',
  oce: 'oc', au: 'oc', aus: 'oc', ap: 'apac', asia: 'apac', sa: 'sam', br: 'sam', brazil: 'sam',
};
const AUTO = new Set(['auto', 'automatic', 'nearest', 'any']);
export function regionOf(v: string): string | 'auto' | null {
  const n = norm(v);
  if (AUTO.has(n)) return 'auto';
  if (STATUS_REGION_LABEL[n]) return n;
  if (REGION_ALIAS[n]) return REGION_ALIAS[n];
  for (const [k, label] of Object.entries(STATUS_REGION_LABEL)) if (norm(label) === n || (DEDICATED_CITY[k] && norm(DEDICATED_CITY[k]) === n)) return k;
  return null;
}
