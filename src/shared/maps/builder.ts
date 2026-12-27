/* A small builder for designing symmetric maps by coordinates instead of typing ASCII by hand.
 Design the left (red) half, smooth its corners, then mirror it into a full map. */
import { mirrorHalf, type MapDef, type MapMode } from '../map';
import { countBuild } from './lazy';

type P = [number, number];
const SOLID = '#';
const isWall = (c: string | undefined) => c === undefined || c === SOLID;

export class Half {
  readonly w: number;
  readonly h: number;
  private g: string[][];
  links: { button: P; targets: P[] }[] = [];
  portals: [P, P][] = [];
  crossPortals: P[] = [];

  /* `w` × `h` of floor with a wall border on every side except the right, which is the mirror seam. */
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.g = Array.from({ length: h }, (_, y) =>
      Array.from({ length: w }, (_, x) => (y === 0 || y === h - 1 || x === 0 ? SOLID : '.')),
    );
  }

  static fromRows(rows: string[]) {
    countBuild();
    const half = new Half(rows[0].length, rows.length);
    half.g = rows.map((r) => r.split(''));
    return half;
  }

  at(x: number, y: number) {
    return this.g[y]?.[x];
  }

  set(x: number, y: number, c: string) {
    if (y >= 0 && y < this.h && x >= 0 && x < this.w) this.g[y][x] = c;
    return this;
  }

  /* Fill a rectangle (inclusive size w×h) with a tile, walls by default. */
  rect(x: number, y: number, w: number, h: number, c = SOLID) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, c);
    return this;
  }

  clear(x: number, y: number, w: number, h: number) {
    return this.rect(x, y, w, h, '.');
  }

  put(c: string, ...points: P[]) {
    for (const [x, y] of points) this.set(x, y, c);
    return this;
  }

  link(button: P, ...targets: P[]) {
    this.links.push({ button, targets });
    return this;
  }

  /* Round off corners so balls glide around them instead of stopping dead.
     convex: outer corners of wall blocks become 45° slopes. concave: inner corners get a fillet. */
  smooth(opts: { convex?: boolean; concave?: boolean } = { convex: true }) {
    const next = this.g.map((r) => r.slice());
    const floorish = (c: string | undefined) => c !== undefined && c !== SOLID && !'7913'.includes(c);
    for (let y = 1; y < this.h - 1; y++) {
      for (let x = 1; x < this.w; x++) {
        const c = this.g[y][x];
        const up = this.at(x, y - 1), dn = this.at(x, y + 1), lf = this.at(x - 1, y), rt = this.at(x + 1, y);
        if (opts.convex && c === SOLID && x < this.w - 1) {
          const fu = floorish(up), fd = floorish(dn), fl = floorish(lf), fr = floorish(rt);
          const open = [fu, fd, fl, fr].filter(Boolean).length;
          if (open !== 2) continue;
          if (fu && fl && isWall(dn) && isWall(rt)) next[y][x] = '3';
          else if (fu && fr && isWall(dn) && isWall(lf)) next[y][x] = '1';
          else if (fd && fl && isWall(up) && isWall(rt)) next[y][x] = '9';
          else if (fd && fr && isWall(up) && isWall(lf)) next[y][x] = '7';
        }
        if (opts.concave && c === '.') {
          const wu = isWall(up), wd = isWall(dn), wl = isWall(lf), wr = isWall(rt);
          const walls = [wu, wd, wl, wr].filter(Boolean).length;
          if (walls !== 2) continue;
          if (wu && wl) next[y][x] = '7';
          else if (wu && wr && x < this.w - 1) next[y][x] = '9';
          else if (wd && wl) next[y][x] = '1';
          else if (wd && wr && x < this.w - 1) next[y][x] = '3';
        }
      }
    }
    this.g = next;
    return this;
  }

  rows() {
    return this.g.map((r) => r.join(''));
  }
}

interface MapMeta {
  id: string;
  name: string;
  mode: MapMode;
  description: string;
  rotate: boolean;
  overlap?: boolean;
  gravity?: number;
  author?: string;
}

/* Mirror a half into a full map; links and portals are copied to the other side. */
export function finish(half: Half, meta: MapMeta): MapDef {
  const { tiles, map } = mirrorHalf(half.rows(), { rotate: meta.rotate, overlap: meta.overlap });
  return {
    id: meta.id,
    name: meta.name,
    author: meta.author ?? 'TagBalls',
    mode: meta.mode,
    gravity: meta.gravity,
    description: meta.description,
    tiles,
    links: half.links.flatMap((l) => [l, { button: map(l.button), targets: l.targets.map(map) }]),
    portals: [
      ...half.portals.flatMap(([a, b]) => [[a, b], [map(a), map(b)]] as [P, P][]),
      ...half.crossPortals.map((p) => [p, map(p)] as [P, P]),
    ],
  };
}

/* Corner smoothing for a whole map (edges count as wall). Same rules as Half.smooth. */
export function smoothTiles(rows: string[], opts: { convex?: boolean; concave?: boolean } = { convex: true, concave: true }) {
  countBuild();
  const g = rows.map((r) => r.split(''));
  const H = g.length, W = Math.max(...rows.map((r) => r.length));
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? SOLID : g[y][x] ?? SOLID);
  const wall = (c: string) => c === SOLID || c === ' ';
  const floorish = (c: string) => !wall(c) && !'7913'.includes(c);
  const next = g.map((r) => r.slice());
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const c = at(x, y);
      const up = at(x, y - 1), dn = at(x, y + 1), lf = at(x - 1, y), rt = at(x + 1, y);
      if (opts.convex && wall(c)) {
        const fu = floorish(up), fd = floorish(dn), fl = floorish(lf), fr = floorish(rt);
        if ([fu, fd, fl, fr].filter(Boolean).length !== 2) continue;
        /* only where the wall is solid behind the corner: on a wall one tile thick, cutting the outside too would
           leave two diagonals touching at a point (a gap you can see through); there only the inside gets rounded */
        if (fu && fl && wall(dn) && wall(rt) && wall(at(x + 1, y + 1))) next[y][x] = '3';
        else if (fu && fr && wall(dn) && wall(lf) && wall(at(x - 1, y + 1))) next[y][x] = '1';
        else if (fd && fl && wall(up) && wall(rt) && wall(at(x + 1, y - 1))) next[y][x] = '9';
        else if (fd && fr && wall(up) && wall(lf) && wall(at(x - 1, y - 1))) next[y][x] = '7';
      }
    }
  }
  /* concave after convex, only where both walls of the inner corner stay whole (as Half.smooth): on a staircase the
     step's wall corner is cut already, and a fillet beside it would leave two diagonals side by side with a notch */
  const whole = (i: number, j: number) => wall(at(i, j)) && wall(next[j]?.[i] ?? SOLID);
  for (let y = 0; y < H && opts.concave; y++) {
    for (let x = 0; x < W; x++) {
      if (at(x, y) !== '.') continue;
      const wu = wall(at(x, y - 1)), wd = wall(at(x, y + 1)), wl = wall(at(x - 1, y)), wr = wall(at(x + 1, y));
      if ([wu, wd, wl, wr].filter(Boolean).length !== 2) continue;
      if (wu && wl) { if (whole(x, y - 1) && whole(x - 1, y)) next[y][x] = '7'; }
      else if (wu && wr) { if (whole(x, y - 1) && whole(x + 1, y)) next[y][x] = '9'; }
      else if (wd && wl) { if (whole(x, y + 1) && whole(x - 1, y)) next[y][x] = '1'; }
      else if (wd && wr) { if (whole(x, y + 1) && whole(x + 1, y)) next[y][x] = '3'; }
    }
  }
  return next.map((r) => r.join(''));
}
