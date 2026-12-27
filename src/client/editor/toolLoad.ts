/* The editor's four big tools (Draw wall: cadTool, Free objects: objectTool, Contraptions: contraptionTool, Map art:
   artTool), each loaded the first time it's used: picked, or needed by the map that's open (its drawn walls, objects,
   contraptions or art, for the Pointer's picks). They were about 350 KB of the editor's first load, which opens on the
   Pointer. Their palette icons and the contraptions drawn on the map are editor/toolBits.tsx, loaded with the editor. */
export type BigTool = 'draw' | 'obj' | 'ct' | 'art' | 'decor' | 'hint';
type Mods = { draw: typeof import('./cadTool'); obj: typeof import('./objectTool'); ct: typeof import('./contraptionTool'); art: typeof import('./artTool'); decor: typeof import('./decorTool'); hint: typeof import('./hintTool') };
const LOAD: { [K in BigTool]: () => Promise<Mods[K]> } = {
  draw: () => import('./cadTool'),
  obj: () => import('./objectTool'),
  ct: () => import('./contraptionTool'),
  art: () => import('./artTool'),
  decor: () => import('./decorTool'),
  /* (the Hints tool, with the hints' drawings: game/hintArt.ts) */
  hint: () => import('./hintTool'),
};
/* the loaded files, by tool */
export const toolMods: Partial<Mods> = {};
const loading: Partial<Record<BigTool, Promise<void>>> = {};
export const isBigTool = (t: string): t is BigTool => t in LOAD;
export function loadTool(k: BigTool): Promise<void> {
  if (toolMods[k]) return Promise.resolve();
  return (loading[k] ??= LOAD[k]().then(
    (m) => void ((toolMods as Record<BigTool, unknown>)[k] = m),
    (e) => {
      delete loading[k];
      throw e;
    },
  ));
}
