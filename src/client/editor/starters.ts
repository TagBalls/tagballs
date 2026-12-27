/* Mode templates drawn from a small description each: the left (red) half of a small map, mirrored by the map builder
   (shared/maps/builder.ts), plus the mode's settings. editor/modeTemplates.ts lists them first; a new mode adds one
   entry here (or one line in modeTemplates.ts MODE_STARTS when a built-in map of it is already small). */
import type { MapDef, MapMode } from '../../shared/map';
import { Half, finish } from '../../shared/maps/builder';

interface Starter {
  /* the template id (modeTemplates.ts, /editor?template=<id>) */
  id: string;
  name: string;
  /* the chooser card's line */
  line: string;
  /* the editor's hint once it is loaded: the pieces that make the mode */
  needs: string;
  /* one of the three games the site leads with (ui/keyModes.tsx KEY_MODES): on the chooser's first view */
  key?: true;
  art?: string;
  /* the half's size: [w, h] */
  half: [number, number];
  mode: MapMode;
  /* turned (point) symmetry, else mirrored left to right; `overlap`: the seam column is shared (one center piece) */
  rotate: boolean;
  overlap?: boolean;
  smooth?: boolean;
  extra?: Partial<MapDef>;
  draw(h: Half): void;
}

export const STARTERS: Starter[] = [
  {
    id: 'mode-ctf', name: 'Capture the flag', key: true, art: '/img/plain.svg', half: [17, 18], mode: 'ctf', rotate: true, smooth: true,
    line: 'Two bases, a flag each. Bring theirs home.',
    needs: 'Capture the flag needs a red flag (R), a blue flag (B) and spawns for each team.',
    draw: (h) => h.rect(1, 4, 5, 1).rect(1, 13, 5, 1).put('R', [2, 8]).put('r', [2, 6], [2, 11], [4, 7], [4, 10])
      .rect(9, 3, 2, 4).rect(9, 11, 2, 4).rect(14, 8, 3, 2).put('o', [7, 2], [7, 15]).put('*', [12, 8]).put('%', [13, 2]),
  },
  {
    id: 'mode-gravity', name: 'Gravity games', key: true, art: '/img/plain.svg', half: [16, 14], mode: 'ctf', rotate: false, extra: { gravity: 10 },
    line: 'Side view. Jump up the ledges, grab the flag, drop home.',
    needs: 'A gravity map: gravity on (Map tab), ledges a jump apart, a flag and spawns for each team.',
    draw: (h) => h.rect(1, 4, 5, 1).put('R', [3, 3]).put('r', [2, 3], [4, 3], [2, 12], [5, 12])
      .rect(3, 10, 4, 1).rect(8, 7, 4, 1).rect(12, 4, 4, 1).put('o', [10, 12]).put('*', [11, 6]).put('%', [14, 3]),
  },
  {
    id: 'mode-egg', name: 'Eggball', key: true, art: '/img/plain.svg', half: [14, 16], mode: 'egg', rotate: false, overlap: true, smooth: true, extra: { scoreIn: 'own' },
    line: 'Carry or throw the egg into your end zone.',
    needs: 'Eggball needs one egg (e) and an end zone for each team ([ and ]).',
    draw: (h) => h.rect(1, 1, 3, 14, ']').put('r', [6, 4], [6, 11], [5, 7]).put('#', [8, 4], [8, 11]).put('o', [10, 2], [10, 13]).put('e', [13, 7]),
  },
  {
    id: 'mode-disc', name: 'Frisbee', half: [16, 14], mode: 'disc', rotate: false, overlap: true, smooth: true, extra: { scoreIn: 'own' },
    line: 'Pass the disc and catch it in your end zone.',
    needs: 'Frisbee needs one disc spot (the egg tile, e) and an end zone for each team ([ and ]).',
    draw: (h) => h.rect(1, 1, 3, 12, ']').put('r', [7, 3], [7, 10], [6, 6]).put('~', [10, 3], [10, 10]).put('o', [12, 6]).put('%', [13, 1]).put('e', [15, 6]),
  },
  {
    id: 'mode-nf', name: 'Neutral flag', half: [16, 18], mode: 'nf', rotate: false, overlap: true, smooth: true,
    line: 'One flag in the middle. Take it to their end.',
    needs: 'Neutral flag needs one neutral flag (Y), an end zone for each team ([ and ]) and spawns.',
    draw: (h) => h.rect(1, 1, 2, 16, '[').put('r', [5, 6], [5, 11], [6, 8]).rect(9, 3, 2, 4).rect(9, 11, 2, 4)
      .put('o', [12, 2], [12, 15]).rect(13, 7, 3, 1).rect(13, 10, 3, 1).put('Y', [15, 8]),
  },
  {
    id: 'mode-rally', name: 'Rally', half: [16, 14], mode: 'rally', rotate: false, overlap: true, smooth: true,
    line: 'Push the big ball into their goal.',
    needs: 'Rally needs one rally ball (Q) and a goal for each team ([ and ]).',
    draw: (h) => h.rect(1, 4, 2, 6, '[').put('r', [5, 5], [5, 8], [7, 6]).rect(9, 2, 2, 2).rect(9, 10, 2, 2).put('o', [12, 1], [12, 12]).put('Q', [15, 6]),
  },
];

export const makeStarter = (s: Starter): MapDef => {
  const h = new Half(s.half[0], s.half[1]);
  s.draw(h);
  if (s.smooth) h.smooth({ convex: true, concave: true });
  const def = finish(h, { id: 'new', name: `${s.name} template`, mode: s.mode, rotate: s.rotate, overlap: s.overlap, description: '' });
  const out: MapDef = { ...def, ...s.extra, author: '' };
  /* (no empty fields: a template saves as a map made by hand would) */
  delete out.description;
  if (!out.gravity) delete out.gravity;
  return out;
};
