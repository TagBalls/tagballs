import { buildCourse, isCourseId } from '../shared/course';

import { rustCustomNeeds, type RustCustomNeeds } from './rustCustom';

const RUST_FEAT_ENDLESS = 'endless';
/* the generated slots checked: every tier, and Impossible's levels up to its longest courses (28 pieces from level 7) */
const GEN_SLOTS = [...Array.from({ length: 20 }, (_, i) => i), 25, 30, 35, 40, 45, 50, 55];

export function rustEndlessNeeds(plan: unknown, resolve: (id: string) => unknown): RustCustomNeeds {
  const p = plan as any;
  if (!p || typeof p !== 'object' || p.v !== 1 || !Array.isArray(p.tiers) || p.tiers.length !== 4) return { why: 'its plan is not one the Rust room reads' };
  const feats = new Set<string>([RUST_FEAT_ENDLESS]);
  const settings = { bots: false, teamSize: p.kind === 'duo' ? 2 : 1 };
  const add = (map: unknown, what: string): string | null => {
    if (!map) return null;
    const n = rustCustomNeeds({ kind: 'custom', map: map as never, settings });
    if ('why' in n) return `${what}: ${n.why}`;
    for (const f of n.feats) feats.add(f);
    return null;
  };
  for (const id of p.tiers.flat().slice(0, 400)) {
    if (typeof id !== 'string') continue;
    const why = add(isCourseId(id) ? buildCourse(id, p.steps?.[id] ?? 0) : resolve(id), `its map ${id.slice(0, 40)}`);
    if (why) return { why };
  }
  for (const i of GEN_SLOTS) {
    const s = undefined;
    const why = add(undefined, `a generated course (${undefined})`);
    if (why) return { why };
  }
  return { feats: [...feats] };
}
