/* A small kit for the built-in gravity courses (Reach the goal, everyone on their own): a grid that starts as solid
   rock, rooms carved out of it, and the gravity pieces placed by coordinates with their settings. Each course file
   (springboard.ts, updraft.ts, ...) builds its map with one of these and finishes it with `done`, which adds the trims
   that make every floor read at a glance and the art layers behind it. Looks only beyond the tiles and pieceOpts:
   nothing here changes how a piece plays. */
import type { MapDef } from '../map';
import { encPts, q, type ArtItem, type Pt } from '../mapArt';
import { countBuild } from './lazy';

type Cell = [number, number];

export class Course {
  readonly g: string[][];
  readonly pieceOpts: NonNullable<MapDef['pieceOpts']> = {};
  readonly wallMat: NonNullable<MapDef['wallMat']> = {};
  readonly marks: NonNullable<MapDef['marks']> = [];
  readonly art: ArtItem[] = [];
  readonly over: ArtItem[] = [];
  constructor(readonly w: number, readonly h: number) {
    countBuild();
    this.g = Array.from({ length: h }, () => new Array<string>(w).fill('#'));
  }
  set(x: number, y: number, c: string) {
    if (x > 0 && y > 0 && x < this.w - 1 && y < this.h - 1) this.g[y][x] = c;
  }
  at(x: number, y: number) {
    return this.g[y]?.[x];
  }
  /* a rectangle from (x0, y0) to (x1, y1), inclusive */
  fill(x0: number, x1: number, y0: number, y1: number, c: string) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, c);
  }
  carve(x0: number, x1: number, y0: number, y1: number) {
    this.fill(x0, x1, y0, y1, '.');
  }
  rock(x0: number, x1: number, y0: number, y1: number) {
    this.fill(x0, x1, y0, y1, '#');
  }
  spikes(x0: number, x1: number, y: number) {
    this.fill(x0, x1, y, y, '*');
  }
  /* a spring on each tile from x0 to x1 in row y (sitting on the floor under it): k its strength (SPRING_KICKS), dir
     its way when not straight up (eighths of a turn from →, clockwise: 7 ↗, 5 ↖, 0 →, 4 ←) */
  springs(x0: number, x1: number, y: number, o: { k?: number; dir?: number } = {}) {
    for (let x = x0; x <= x1; x++) {
      this.set(x, y, '5');
      if (o.k !== undefined || o.dir !== undefined) this.pieceOpts[`${x},${y}`] = { ...(o.k !== undefined ? { k: o.k } : {}), ...(o.dir !== undefined ? { dir: o.dir } : {}) };
    }
  }
  /* fans from x0 to x1 in row y, blowing up (or `dir`) */
  fans(x0: number, x1: number, y: number, dir?: number) {
    for (let x = x0; x <= x1; x++) {
      this.set(x, y, '0');
      if (dir !== undefined) this.pieceOpts[`${x},${y}`] = { dir };
    }
  }
    /* a painted zone: low gravity (':' with share k) or flip ('|') */
  zone(x0: number, x1: number, y0: number, y1: number, c: ':' | '|', k?: number) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (this.at(x, y) !== '.') continue;
      this.set(x, y, c);
      if (k !== undefined) this.pieceOpts[`${x},${y}`] = { k };
    }
  }
  /* a grind rail from (x, y): flat (0), falling (1) or rising (7), `len` tiles along x */
  rail(x: number, y: number, len: number, dir: 0 | 1 | 7 = 0) {
    this.set(x, y, '/');
    this.pieceOpts[`${x},${y}`] = { len, post: 1, ...(dir ? { dir } : {}) };
  }
  /* a kicker on the floor: 7 launches ↗, 5 ↖ */
  kicker(x: number, y: number, dir: 7 | 5 = 7) {
    this.set(x, y, ',');
    if (dir !== 7) this.pieceOpts[`${x},${y}`] = { dir };
  }
  /* bouncy wall tiles (wallMat 'bouncy'; the map's `bouncy` sets how hard) */
  bouncy(x0: number, x1: number, y0: number, y1: number) {
    this.fill(x0, x1, y0, y1, '#');
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.wallMat[`${x},${y}`] = 'bouncy';
  }
  put(c: string, ...cells: Cell[]) {
    for (const [x, y] of cells) this.set(x, y, c);
  }
  /* n spawns along row y from x, two tiles apart (a crowd starts side by side) */
  spawns(x: number, y: number, n = 6) {
    for (let i = 0; i < n; i++) this.set(x + 2 * i, y, 'r');
  }
  coin(x: number, y: number) {
    this.marks.push({ k: 'coin', x, y });
  }
  goal(x: number, y: number, w: number, h: number) {
    this.marks.push({ k: 'goal', x, y, w, h });
  }

  /* ---- art (looks only) ---- */
  rect(x: number, y: number, w: number, h: number, o: Partial<ArtItem>, over = false) {
    (over ? this.over : this.art).push({ k: 'rect', x: q(x + w / 2), y: q(y + h / 2), p: [q(w), q(h)], ...o });
  }
  ell(cx: number, cy: number, w: number, h: number, o: Partial<ArtItem>, over = false) {
    (over ? this.over : this.art).push({ k: 'ell', x: q(cx), y: q(cy), p: [q(w), q(h)], ...o });
  }
  poly(pts: Pt[], o: Partial<ArtItem>, over = false) {
    (over ? this.over : this.art).push({ k: 'path', x: 0, y: 0, p: encPts(pts), z: 1, ...o });
  }
  /* a chevron pointing the way (dx, dy one of ±1/0), drawn faint on the floor layer: where to go, without words */
  chevron(cx: number, cy: number, dx: number, dy: number, c: string, s = 0.9) {
    const px = -dy, py = dx;
    const tip: Pt = [cx + dx * s, cy + dy * s];
    const a: Pt = [cx - dx * s * 0.2 + px * s, cy - dy * s * 0.2 + py * s];
    const b: Pt = [cx - dx * s * 0.2 - px * s, cy - dy * s * 0.2 - py * s];
    const a2: Pt = [a[0] - dx * s * 0.6, a[1] - dy * s * 0.6], b2: Pt = [b[0] - dx * s * 0.6, b[1] - dy * s * 0.6], tip2: Pt = [tip[0] - dx * s * 0.6, tip[1] - dy * s * 0.6];
    this.poly([a, tip, b, b2, tip2, a2], { f: c, o: 0.55 });
  }

  /* the map: every open floor gets a trim on its top face (trim, e.g. 'moss' or 'neon'), the rest keeps the pack's
     wall; zones and pieces as placed */
  done(meta: Pick<MapDef, 'id' | 'name' | 'description'> & Partial<MapDef> & { trim: string; tex?: string }): MapDef {
    const tiles = this.g.map((r) => r.join(''));
    const wallStyle: Record<string, string> = {};
    const style = `${meta.tex ?? ''}+${meta.trim}:::n`, mats = Object.keys(this.wallMat).length > 0;
    for (let y = 1; y < this.h - 1; y++) {
      const row = tiles[y], up = tiles[y - 1];
      for (let x = 1; x < this.w - 1; x++) {
        if (row.charCodeAt(x) !== 35 /* # */) continue;
        const c = up.charCodeAt(x);
        /* (open: anything but a wall or spikes; a row shorter than the course reads as not open) */
        if (c !== c || c === 35 || c === 42 /* * */) continue;
        if (mats && this.wallMat[`${x},${y}`]) continue;
        wallStyle[`${x},${y}`] = style;
      }
    }
    const { trim: _t, tex: _x, ...rest } = meta;
    const layers = [{ id: 'back', name: 'Back', at: 'under' as const, items: this.art }];
    if (this.over.length) layers.push({ id: 'marks', name: 'Marks', at: 'over' as const, items: this.over } as unknown as (typeof layers)[number]);
    return {
      author: 'TagBalls',
      mode: 'ctf',
      gravity: 11,
      goal: {},
      /* a course is run alone: no bots seated (a timed solo room, the Maps page's game and the Rust room agree) */
      game: { bots: false },
      viewZoom: 1.25,
      tiles,
      ...(Object.keys(this.pieceOpts).length ? { pieceOpts: this.pieceOpts } : {}),
      ...(Object.keys(this.wallMat).length ? { wallMat: this.wallMat } : {}),
      wallStyle,
      marks: this.marks,
      art: { layers },
      ...rest,
    };
  }
}

/* a sky of horizontal bands, top to bottom (colours and opacities), over the whole map */
export function sky(c: Course, bands: [string, number][]) {
  const n = bands.length, h = c.h / n;
  bands.forEach(([f, o], i) => c.rect(0, i * h, c.w, h + 0.02, { f, o }));
}

export function withDecor(def: MapDef, k: 'city' | 'garden' | 'cave' | 'works' | 'hall', d?: number): MapDef {
  return { ...def, art: { ...(def.art ?? {}), decor: { k, ...(d !== undefined ? { d } : {}) } } as MapDef['art'] };
}
type Prop = [k: string, x: number, y: number, s?: number, flip?: boolean];
export function withProps(def: MapDef, ps: Prop[]): MapDef {
  const items = ps.map(([k, x, y, s = 100, f = false]) => [k, Math.round(x * 8), Math.round(y * 8), s, 0, f ? 1 : 0, 0]);
  return { ...def, art: { ...(def.art ?? {}), decor: { ...(def.art?.decor ?? {}), a: 'mine', items } } as MapDef['art'] };
}
