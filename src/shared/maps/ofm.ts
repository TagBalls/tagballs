import type { MapDef } from '../map';

/* the top-left quarter (16 columns plus the middle one, 11 rows plus the middle one); mirrored both ways */
const QUARTER = [
  '#################',
  '#7...............',
  '#................',
  '#..r....*........',
  '#......31...o....',
  '#..o...97........',
  '#...........%....',
  '#.@..............',
  '##......*........',
  '#9...............',
  '#.....o..........',
  '#...............Y',
]
/* mirrored side to side: spawns swap color, corners turn (a corner's solid side flips) */
const FLIP: Record<string, string> = { r: 'b', b: 'r', '7': '9', '9': '7', '1': '3', '3': '1' };
const VFLIP: Record<string, string> = { '7': '1', '1': '7', '9': '3', '3': '9' };

function mirror(q: string[]): string[] {
  const rows = q.map((row) => {
    const left = row.slice(0, -1), mid = row.slice(-1);
    const right = [...left].reverse().map((c) => FLIP[c] ?? c).join('');
    return left + mid + right;
  });
  /* the middle row (the flag's) once, the others mirrored top to bottom (the same spawn colors) */
  return [...rows, ...rows.slice(0, -1).reverse().map((row) => [...row].map((c) => VFLIP[c] ?? c).join(''))];
}

const OFM_PLACEHOLDER: MapDef = {
  id: 'ofm-keep',
  name: 'Keep',
  author: 'TagBalls',
  mode: 'nf',
  holdWin: 2,
  description: 'One flag in the middle. Hold it longest to win, or past half the clock.',
  tiles: mirror(QUARTER),
};

export const OFM_BUILTIN: MapDef[] = [OFM_PLACEHOLDER];
