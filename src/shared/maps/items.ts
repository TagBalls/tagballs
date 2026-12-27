import type { MapDef } from '../map';
import type { MapObject } from '../objects';

function build(): MapDef {
  const W = 40, H = 20;
  const g: string[][] = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (y === 0 || y === H - 1 || x === 0 || x === W - 1 ? '#' : '.')));
  const set = (x: number, y: number, c: string) => (g[y][x] = c);
  set(3, 10, 'R'); set(2, 8, 'r'); set(2, 12, 'r');
  set(W - 4, 10, 'B'); set(W - 3, 8, 'b'); set(W - 3, 12, 'b');
  /* a spike strip to hover over (with a gap to walk round), bottom middle */
  for (let x = 15; x <= 24; x++) set(x, 14, '*');
  /* a wall to blink through, top middle */
  for (let y = 5; y <= 8; y++) set(20, y, '#');
  const objects: MapObject[] = [];
  let n = 0;
  const pad = (x: number, y: number, it: string, uses?: number, back?: number) => {
    const params: Record<string, string | number> = { it };
    if (uses !== undefined) params.n = uses;
    if (back !== undefined) params.re = back;
    objects.push({ id: `ip${++n}`, kind: 'item', x, y, angle: 0, params });
  };
  /* one of each along the top: 3 uses, back after 10 s */
  pad(7.5, 3.5, 'dash'); pad(10.5, 3.5, 'blink'); pad(13.5, 3.5, 'hover'); pad(16.5, 3.5, 'bomb'); pad(9, 6.5, 'mine');
  /* the same on the blue side */
  pad(W - 7.5, 3.5, 'dash'); pad(W - 10.5, 3.5, 'blink'); pad(W - 13.5, 3.5, 'hover'); pad(W - 16.5, 3.5, 'bomb'); pad(W - 9, 6.5, 'mine');
  /* reload stations: Hover by the spikes, Blink by the wall (2 uses, always there) */
  pad(13.5, 15.5, 'hover', 2, 0); pad(W - 13.5, 15.5, 'hover', 2, 0);
  pad(18, 6.5, 'blink', 1, 0); pad(W - 18, 6.5, 'blink', 1, 0);
  /* an unlimited Bomb in the middle, back after 20 s */
  pad(20, 11, 'bomb', 0, 20);
  return {
    id: 'lab-items',
    name: 'Lab: Item pads',
    author: 'TagBalls',
    mode: 'ctf',
    description: 'A pad of each item, reload stations, spikes to hover over and a wall to blink through.',
    tiles: g.map((r) => r.join('')),
    objects,
    signs: {
      '5,3': 'Roll over a pad to take its item. Press H to use it. One item at a time.',
      '12,16': 'Reload stations never go away. Hover over the spikes.',
      '16,7': 'Blink through the wall.',
    },
  };
}

const LAB_ITEMS: MapDef = build();
export const ITEM_MAPS: MapDef[] = [LAB_ITEMS];
