
/* [column, row] of 40 px cells in tiles.png */
export const CELL = {
  spike: [12, 0], redBall: [14, 0], blueBall: [15, 0],
  bomb: [12, 1], bombOff: [12, 2],
  flag: [13, 1], redFlag: [14, 1], blueFlag: [15, 1],
  flagTaken: [13, 2], redFlagTaken: [14, 2], blueFlagTaken: [15, 2],
  gateOff: [12, 3], gateAll: [13, 3], gateRed: [14, 3], gateBlue: [15, 3],
  grip: [12, 4], blast: [12, 5], hunter: [12, 6], powerupEmpty: [12, 8],
  floor: [13, 4], redTile: [14, 4], blueTile: [15, 4], redEnd: [14, 5], blueEnd: [15, 5], yellowTile: [13, 5],
  button: [13, 6],
} as const satisfies Record<string, readonly [number, number]>;
export type CellName = keyof typeof CELL;

const WALL_TABLE =
  '310:21,15 410:22,15 110:22,16 210:21,16 310d:1,7 410d:2,7 210d:1,8 321:9,19 421:10,19 121:10,20 221:9,20 ' +
  '321d:3,5 421d:4,5 221d:3,6 332:13,19 432:14,19 132:14,20 232:13,20 332d:19,5 432d:20,5 132d:20,6 343:1,15 ' +
  '443:2,15 143:2,16 243:1,16 343d:21,7 443d:22,7 143d:22,8 354:3,13 454:4,13 154:4,14 254:3,14 454d:18,3 ' +
  '154d:18,4 254d:17,4 365:13,17 465:14,17 165:14,18 265:13,18 465d:22,3 165d:22,4 265d:21,4 376:9,17 476:10,17 ' +
  '176:10,18 276:9,18 376d:1,3 176d:2,4 276d:1,4 307:19,13 407:20,13 107:20,14 207:19,14 307d:5,3 107d:6,4 ' +
  '207d:5,4 320:3,15 420:4,15 220:3,16 320d:21,1 420d:22,1 220d:21,2 331:11,13 431:12,13 131:12,14 231:11,14 ' +
  '331d:11,1 431d:12,1 342:19,15 442:20,15 142:20,16 342d:1,1 442d:2,1 142d:2,2 353:9,11 453:10,11 153:10,12 ' +
  '253:9,12 453d:14,3 153d:14,4 464:8,19 164:8,20 264:7,20 464d:4,7 164d:4,8 264d:3,8 375:11,5 475:12,5 175:12,8 ' +
  '275:11,8 175d:12,6 275d:11,6 306:15,19 106:16,20 206:15,20 306d:19,7 106d:20,8 206d:19,8 317:13,11 417:14,11 ' +
  '117:14,12 217:13,12 317d:9,3 217d:9,4 327:15,17 427:16,17 101:8,10 227:15,18 327d:17,7 227d:17,8 330:17,15 ' +
  '430:18,15 112:4,0 230:17,16 330d:7,1 430d:8,1 341:5,15 441:6,15 141:6,16 223:19,0 341d:15,1 441d:16,1 ' +
  '352:7,17 452:8,17 152:8,18 234:15,10 452d:6,7 152d:6,8 345:15,13 463:20,17 163:20,18 263:19,18 463d:4,1 ' +
  '163d:4,2 356:13,15 474:18,19 174:18,20 274:17,20 174d:20,10 274d:19,10 305:5,19 467:10,15 105:6,20 205:5,20 ' +
  '105d:4,10 205d:3,10 316:3,17 470:8,13 116:4,18 216:3,18 316d:19,1 216d:19,2 337:21,19 437:22,19 102:0,14 ' +
  '237:21,20 337d:21,9 102d:0,0 340:17,21 440:18,21 113:12,16 213:11,16 340d:7,5 440d:16,5 351:1,19 451:2,19 ' +
  '151:2,20 224:23,14 224d:23,0 451d:2,9 335:23,17 462:0,11 162:0,10 235:23,18 462d:0,9 162d:0,12 346:23,15 ' +
  '473:16,13 173:16,14 273:15,14 346d:5,9 173d:18,6 357:11,21 457:12,21 104:12,10 204:11,10 104d:14,10 204d:9,10 ' +
  '315:7,13 460:0,15 115:8,14 215:7,14 460d:18,9 215d:5,6 326:23,11 471:0,17 171:0,18 226:23,10 326d:23,9 ' +
  '226d:23,12 347:19,21 447:20,21 103:18,12 203:17,12 347d:7,3 103d:8,2 350:3,21 450:4,21 114:6,12 214:5,12 ' +
  '214d:15,2 450d:16,3 325:9,15 461:8,7 161:8,8 225:9,16 225d:17,10 461d:16,9 336:15,7 472:14,15 172:14,16 ' +
  '236:15,8 336d:7,9 172d:6,10 300:11,11 400:12,11 100:12,12 200:11,12 300d:11,17 400d:12,17 100d:12,20 ' +
  '200d:11,20';

const WALLS = new Map<string, number>();
for (const e of WALL_TABLE.split(' ')) {
  const [k, v] = e.split(':');
  const [c, r] = v.split(',').map(Number);
  WALLS.set(k, c * 32 + r);
}
/* each corner's quarter from deep inside a wall, to patch the odd quarter the format has no piece for */
export const FULL_QUARTERS = [1, 2, 3, 4].map((k) => WALLS.get(`${k}00`)!);
/* a packed quarter position back to [column, row] in 20 px units */
export const quarterAt = (q: number): [number, number] => [q >> 5, q & 31];

/* Each wall tile's corners: 1 wall, 0 open, 2 a corner piece's solid corner, 3 and 4 a corner the slope cuts through
 (3: open, then wall, going clockwise round the grid point; 4: wall, then open). Order: top left, top right, bottom
 right, bottom left. Rubber walls join up like walls (their bumper is drawn over them). */
const CORNERS: Record<string, readonly [number, number, number, number]> = {
  '#': [1, 1, 1, 1], '=': [1, 1, 1, 1], '~': [1, 1, 1, 1], '&': [1, 1, 1, 1], $: [1, 1, 1, 1],
  '1': [3, 0, 4, 2], /* ◣ */
  '7': [2, 3, 0, 4], /* ◤ */
  '9': [4, 2, 3, 0], /* ◥ */
  '3': [0, 4, 2, 3], /* ◢ */
};

/* The tile each quarter round a grid point belongs to, clockwise from bottom right, as its offset from the point.
 Quarter k of the point is corner k of that tile (0 top left, 1 top right, 2 bottom right, 3 bottom left). */
const AROUND: readonly [number, number][] = [[0, 0], [-1, 0], [-1, -1], [0, -1]];

/* For every tile, its four wall quarters (top left, top right, bottom right, bottom left) as packed tiles.png
 positions, or -1 for none. Only wall and corner tiles get any. */
export function wallQuarters(m: { grid: string[][]; w: number; h: number }): Int16Array {
  const { w, h, grid } = m;
  const out = new Int16Array(w * h * 4).fill(-1);
  const corner = (x: number, y: number, k: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : CORNERS[grid[y][x]]?.[k] ?? 0);
  const v = [0, 0, 0, 0];
  const slot: boolean[] = new Array(8).fill(false);
  for (let py = 0; py <= h; py++) {
    for (let px = 0; px <= w; px++) {
      let any = false, full = true;
      for (let k = 0; k < 4; k++) {
        v[k] = corner(px + AROUND[k][0], py + AROUND[k][1], k);
        if (v[k]) any = true;
        if (v[k] !== 1 && v[k] !== 2) full = false;
      }
      if (!any) continue;
      /* the eight half quarters round the point, clockwise from the ray to the right: wall or open */
      for (let k = 0; k < 4; k++) {
        slot[k * 2] = v[k] === 1 || v[k] === 2 || v[k] === 4;
        slot[k * 2 + 1] = v[k] === 1 || v[k] === 2 || v[k] === 3;
      }
      for (let k = 0; k < 4; k++) {
        if (!v[k]) continue;
        const tx = px + AROUND[k][0], ty = py + AROUND[k][1];
        let span = '00';
        if (!full) {
          /* the run of wall this quarter is part of: back to where it starts, then on to where it ends */
          let s = slot[k * 2] ? k * 2 : k * 2 + 1;
          for (let n = 0; n < 8 && slot[(s + 7) % 8]; n++) s = (s + 7) % 8;
          let e = s;
          for (let n = 0; n < 8 && slot[e % 8]; n++) e++;
          span = `${s}${e % 8}`;
        }
        const key = `${k + 1}${span}`;
        const q = (v[k] === 2 ? WALLS.get(`${key}d`) : undefined) ?? WALLS.get(key);
        if (q !== undefined) out[(ty * w + tx) * 4 + k] = q;
      }
    }
  }
  return out;
}
