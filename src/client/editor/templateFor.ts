/* The template a map's mode starts from (editor/modeTemplates.ts ids), on its own so the map page and the Maps page can
   link to /editor?template=<id> without loading the templates. The editor opens the chooser for an id it lacks. */
import type { MapDef } from '../../shared/map';

function templateIdFor(def: Pick<MapDef, 'mode' | 'mini' | 'gravity' | 'goal'>): string {
  if (def.mode === 'mini') return def.mini ? `mini-${def.mini}` : 'more';
  const flags = def.mode === 'ctf' || def.mode === 'nf';
  if (flags && def.goal) return 'mode-goal';
  if (flags && (def.gravity ?? 0) > 0) return 'mode-gravity';
  return `mode-${def.mode}`;
}
export const templateLink = (def: Pick<MapDef, 'mode' | 'mini' | 'gravity' | 'goal'>) => `/editor?template=${encodeURIComponent(templateIdFor(def))}`;
