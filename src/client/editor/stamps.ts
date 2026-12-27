/* Stamps (small prefabs to paste) and starter templates for new maps. All original designs. */
import { blankMap, type MapDef } from '../../shared/map';
import { Half, finish } from '../../shared/maps/builder';
import { clipFrom, turnClip, type Clip, type P } from './ops';

export interface Stamp { id: string; name: string; hint: string; clip: Clip }

/* `_` leaves the map's tile alone, so stamps blend into what is already there. */
const redBase = clipFrom({
  tiles: [
    '########',
    '#7....9#',
    '#.r..r..',
    '#..R....',
    '#.r..r..',
    '#1....3#',
    '########',
  ],
});

const swapTeams = (c: Clip): Clip => ({ ...c, tiles: c.tiles.map((r) => r.replace(/[RBrb]/g, (ch) => ({ R: 'B', B: 'R', r: 'b', b: 'r' })[ch]!)) });

const gate: { tiles: string[]; links: { button: P; targets: P[] }[] } = {
  tiles: [
    '#ggg#',
    '_..._',
    '__x__',
  ],
  links: [{ button: [2, 2], targets: [[1, 0], [2, 0], [3, 0]] }],
};

export const STAMPS: Stamp[] = [
  { id: 'red-base', name: 'Red base', hint: 'Flag, four spawns, rounded walls', clip: redBase },
  { id: 'blue-base', name: 'Blue base', hint: 'The same, facing the other way', clip: swapTeams(turnClip(redBase, 'fx')) },
  { id: 'gate', name: 'Gate and button', hint: 'Three gates linked to one button', clip: clipFrom(gate) },
  {
    id: 'boost-lane',
    name: 'Boost lane',
    hint: 'A walled lane with a boost at each end',
    clip: clipFrom({ tiles: ['##########', '..........', 'o........o', '..........', '##########'] }),
  },
  {
    id: 'portals',
    name: 'Portal pair',
    hint: 'Two portals, paired both ways',
    clip: clipFrom({ tiles: ['p____p'], portals: [[[0, 0], [5, 0]]] }),
  },
  {
    id: 'ramp-jump',
    name: 'Ramp jump',
    hint: 'Ramps over a one-tile spike moat',
    clip: clipFrom({ tiles: ['######', '..>*..', '..>*..', '..>*..', '######'] }),
  },
  {
    id: 'bomb-trap',
    name: 'Bomb and button',
    hint: 'A button that sets off two bombs',
    clip: clipFrom({ tiles: ['@_@', '___', '_x_'], links: [{ button: [1, 2], targets: [[0, 0], [2, 0]] }] }),
  },
  {
    id: 'powerup-pocket',
    name: 'Powerup pocket',
    hint: 'A powerup tucked behind spikes',
    clip: clipFrom({ tiles: ['#####', '#7.9#', '#.%.#', '*...*', '_..._'] }),
  },
];

interface Template { id: string; name: string; hint: string; make(): MapDef }

const named = (def: MapDef, name: string): MapDef => ({ ...def, id: 'new', name, author: '', description: undefined });

function ctfStarter(): MapDef {
  const h = new Half(22, 24);
  /* base pocket open to the right */
  h.rect(1, 7, 7, 2).rect(1, 15, 7, 2).rect(6, 9, 2, 2).rect(6, 13, 2, 2);
  h.put('R', [3, 12]).put('r', [2, 10], [2, 14], [5, 11], [5, 13]);
  /* field */
  h.rect(11, 4, 2, 5).rect(11, 15, 2, 5).rect(17, 10, 5, 4);
  h.put('o', [3, 3], [3, 20], [15, 12]).put('*', [9, 6], [9, 17], [15, 3], [15, 20]);
  h.put('%', [19, 4], [19, 19]);
  return named(finish(h.smooth({ convex: true, concave: true }), { id: 'new', name: 'Two bases', mode: 'ctf', rotate: true, description: '' }), 'Two bases');
}

function nfStarter(): MapDef {
  const h = new Half(20, 22);
  h.rect(1, 1, 2, 20, '[').put('r', [5, 8], [5, 13], [7, 10]);
  h.rect(9, 3, 2, 5).rect(9, 14, 2, 5).put('o', [13, 3], [13, 18]).put('*', [15, 7], [15, 14]);
  h.rect(17, 9, 3, 1).rect(17, 12, 3, 1).put('Y', [19, 10]);
  const def = finish(h.smooth({ convex: true }), { id: 'new', name: 'Center flag', mode: 'nf', rotate: false, overlap: true, description: '' });
  return named(def, 'Center flag');
}

function duelStarter(): MapDef {
  const h = new Half(15, 16);
  h.put('R', [3, 8]).put('r', [2, 6], [2, 10]);
  h.rect(6, 3, 2, 4).rect(6, 10, 2, 4).rect(11, 7, 4, 2);
  h.put('o', [10, 2], [10, 13]).put('*', [9, 8]);
  return named(finish(h.smooth({ convex: true, concave: true }), { id: 'new', name: 'Duel', mode: 'ctf', rotate: true, description: '' }), 'Duel');
}

export const TEMPLATES: Template[] = [
  { id: 'two-bases', name: 'Two bases', hint: 'Capture the flag, 44×24, turned symmetry', make: ctfStarter },
  { id: 'center-flag', name: 'Center flag', hint: 'Neutral flag, 39×22, end zones at each wall', make: nfStarter },
  { id: 'duel', name: 'Duel', hint: 'Small capture the flag for 1 v 1 or 2 v 2', make: duelStarter },
];

/* New, Blank: really blank, all floor with no walls (the map's edge stops balls) */
export const blankOf = (w: number, h: number, mode: MapDef['mode']): MapDef => ({ ...blankMap(w, h), mode, tiles: Array.from({ length: h }, () => '.'.repeat(w)) });
