/* Templates for new maps, one for every mode and mini-game (the New map window's chooser, and /editor?template=<id>;
   templateFor.ts names a map's): the small described ones (editor/starters.ts) first, then, for the modes and
   mini-games whose built-in map is already a small starter, a copy of that map. Each is named "<Mode> template" and
   says what makes it that mode (`needs`, the editor's hint once loaded). scripts/editor-templates-test.ts fails when a
   mode or a shown mini-game has none, or one stops passing the map checks. */
import type { MapDef } from '../../shared/map';
import { MODE_LABEL } from '../../shared/map';
import { BUILTIN_BY_ID } from '../../shared/maps';
import { MINI_SHOWN } from '../../shared/minis';
import { KNOCK_LIVE } from '../../shared/knockLive';
import { SCRIPT_MAPS } from '../../shared/maps/scripted';
import { STARTERS, makeStarter } from './starters';

export interface ModeTemplate { id: string; name: string; hint: string; needs: string; key?: true; art?: string; group: 'Modes' | 'Mini-games' | 'Scripted'; make: () => MapDef }

const copyOf = (id: string, name: string): MapDef | null => {
  const d = BUILTIN_BY_ID[id];
  if (!d) return null;
  const c = JSON.parse(JSON.stringify(d)) as MapDef;
  return { ...c, id: 'new', name, author: '', description: undefined, source: undefined };
};

/* the modes started from a built-in map: [template id, mode name, map, what makes it the mode] */
const MODE_STARTS: [string, string, string, string][] = [
  ['mode-goal', 'Gravity course', 'goal-climb', 'A course: gravity on, a spawn and a goal zone to reach (Mode pieces).'],
  ['mode-race', MODE_LABEL.race, 'ringside', 'Race needs a start line and checkpoints (the Race course tool, Z).'],
  ['mode-infect', MODE_LABEL.infect, 'graveyard', 'Infection needs spawns. The first ball tagged spreads it.'],
  ['mode-trails', MODE_LABEL.trails, 'trail-ring', 'Light trails needs spawns and room to steer.'],
  ...(KNOCK_LIVE ? ([['mode-knock', MODE_LABEL.knock, 'halo', 'Knockout needs spawns and an edge to fall off.']] as [string, string, string, string][]) : []),
  ['mode-hang', MODE_LABEL.hang, 'hangout', 'A hangout needs spawns. No score, no clock.'],
];

export const MODE_TEMPLATES: ModeTemplate[] = [
  ...STARTERS.map((s): ModeTemplate => ({ id: s.id, name: s.name, hint: s.line, needs: s.needs, key: s.key, art: s.art, group: 'Modes', make: () => makeStarter(s) })),
  ...MODE_STARTS.filter(([, , map]) => BUILTIN_BY_ID[map]).map(([id, name, map, needs]): ModeTemplate => ({
    id,
    name,
    hint: `${BUILTIN_BY_ID[map].name}, ${BUILTIN_BY_ID[map].tiles[0].length}×${BUILTIN_BY_ID[map].tiles.length}`,
    needs,
    group: 'Modes',
    make: () => copyOf(map, `${name} template`)!,
  })),
  ...MINI_SHOWN.filter((m) => BUILTIN_BY_ID[m.map]).map((m): ModeTemplate => ({
    id: `mini-${m.id}`,
    name: m.name,
    hint: m.rule,
    needs: `${m.name}: ${m.rule} The Check tab lists any piece it still needs.`,
    group: 'Mini-games',
    make: () => copyOf(m.map, `${m.name} template`)!,
  })),
];
/* a scripted example map (shared/maps/scripted.ts) as a new draft, script and all (the Scripts tab's Example maps) */
export const scriptMapCopy = (id: string) => (SCRIPT_MAPS.some((m) => m.id === id) ? copyOf(id, `My ${BUILTIN_BY_ID[id].name.toLowerCase()}`) : null);
MODE_TEMPLATES.push(...SCRIPT_MAPS.filter((m) => BUILTIN_BY_ID[m.id]).map((m): ModeTemplate => ({
  id: `script-${m.id}`,
  name: m.name,
  hint: m.description ?? '',
  needs: '',
  group: 'Scripted',
  make: () => scriptMapCopy(m.id)!,
})));
export const MODE_TEMPLATE_BY_ID: Record<string, ModeTemplate> = Object.fromEntries(MODE_TEMPLATES.map((t) => [t.id, t]));
/* the chooser's first view: the three key games */
export const KEY_TEMPLATES = MODE_TEMPLATES.filter((t) => t.key);
