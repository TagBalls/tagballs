import type { MapDef } from '../map';
import type { MapObject } from '../objects';

function build(): MapDef {
  const W = 34, H = 22;
  const g: string[][] = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (y === 0 || y === H - 1 || x === 0 || x === W - 1 ? '#' : '.')));
  const set = (x: number, y: number, c: string) => (g[y][x] = c);
  set(2, 2, 'R'); set(3, 2, 'r'); set(2, 3, 'r');
  set(W - 3, 2, 'B'); set(W - 4, 2, 'b'); set(W - 3, 3, 'b');
  /* spikes along the bottom, with gaps: a downhill tilt rolls you toward them */
  for (let x = 4; x < W - 4; x++) if (x % 6 !== 0) set(x, H - 3, '*');
  /* a few posts to catch on */
  for (const [x, y] of [[10, 9], [23, 9], [16, 13], [17, 13]]) set(x, y, '#');
  const objects: MapObject[] = [];
  let n = 0;
  const sw = (x: number, y: number, angle: number, params?: Record<string, number | string>) => objects.push({ id: `ts${++n}`, kind: 'tilt', x, y, angle, ...(params ? { params } : {}) });
  /* along the top: its arrow (right, 6 s), a toggle (left), turns each press, the way you roll in, a steep one (down, 3 s) */
  sw(7.5, 5.5, 0);
  sw(12.5, 5.5, 180, { secs: 0 });
  sw(17.5, 5.5, 270, { way: 'cycle' });
  sw(22.5, 5.5, 0, { way: 'roll' });
  sw(27.5, 5.5, 90, { k: 2, secs: 3 });
  /* a Tilt item pad (2 uses, back after 5 s) */
  objects.push({ id: 'ti1', kind: 'item', x: 16.5, y: 9.5, angle: 0, params: { it: 'tilt', n: 2, re: 5 } });
  return {
    id: 'lab-tilt',
    name: 'Lab: Tilt switches',
    author: 'TagBalls',
    mode: 'ctf',
    description: 'A switch of each kind, a Tilt item, and spikes along the bottom.',
    tiles: g.map((r) => r.join('')),
    objects,
    signs: {
      '7,7': 'Roll onto a switch: the floor tilts its way for 6 s.',
      '12,7': 'A toggle: tilted until pressed again.',
      '17,7': 'Turns a quarter each press.',
      '22,7': 'Tilts the way you roll in.',
      '27,7': 'Steep, 3 s, toward the spikes.',
      '16,11': 'A Tilt item: press H to tilt the floor the way you roll.',
    },
  };
}

export const LAB_TILT: MapDef = build();
