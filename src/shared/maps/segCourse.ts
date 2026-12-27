import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';

export type Seg =
  | { k: 'rock'; n: number; ice?: boolean; cp?: boolean }
  | { k: 'gap'; n: number; rise?: number; tip?: boolean; roof?: number; jump: 'one' | 'two' | 'tap'; off?: number; hold?: number; air?: number }
  | { k: 'brittle'; n: number; warn?: number }
  | { k: 'shaft'; h: number; kicks: number }
  | { k: 'drop'; d: number; n: number; patch?: [number, number]; ice?: boolean; off?: number; hold?: number }
  | { k: 'spring'; n: number; rise: number; sk?: number; lip?: number; tip?: boolean }
  | { k: 'float'; n: number; rise?: number; lg?: number; roof?: number; jump: 'one' | 'two' | 'tap'; off?: number; hold?: number }
  | { k: 'bridge'; n: number; ph: 0 | 1; w?: number; go?: boolean }
  | { k: 'gate'; ph: 0 | 1; w?: number; go?: boolean };

/* where each segment is: its first and last x, its floor's top row */
interface SegAt { a: number; b: number; top: number }
const HEAD = 8;
const PIT = 4;

function layout(segs: Seg[]): { at: SegAt[]; w: number; h: number; dy: number } {
  let x = 1, top = 0;
  const raw: SegAt[] = [];
  for (const s of segs) {
    if (s.k === 'shaft') {
      /* the left wall's column, five open, then the next floor (h higher) starts */
      raw.push({ a: x, b: x + 5, top });
      x += 6;
      top -= s.h;
      continue;
    }
    if (s.k === 'drop') {
      top += s.d;
      raw.push({ a: x, b: x + s.n - 1, top });
      x += s.n;
      continue;
    }
    if (s.k === 'gate') {
      raw.push({ a: x, b: x + 1, top });
      x += 2;
      continue;
    }
    raw.push({ a: x, b: x + s.n - 1, top });
    x += s.n;
    if (s.k === 'gap' || s.k === 'spring' || s.k === 'float') top -= s.rise ?? 0;
  }
  const lo = Math.min(...raw.map((r, i) => r.top - HEAD - (segs[i].k === 'shaft' ? (segs[i] as { h: number }).h + 2 : 0)));
  const hi = Math.max(...raw.map((r) => r.top + PIT + 1));
  const dy = 2 - lo;
  return { at: raw.map((r) => ({ ...r, top: r.top + dy })), w: x + 1, h: hi + dy + 3, dy };
}

export interface SegLook {
  id: string;
  name: string;
  description: string;
  trim: string;
  decor: 'city' | 'garden' | 'cave' | 'works' | 'hall';
  sky: [string, number][];
}

export function segCourse(segs: Seg[], look: SegLook): MapDef {
  const { at, w, h } = layout(segs);
  const c = new Course(w, h);
  const traps: NonNullable<MapDef['traps']> = {};
  /* pass 1: the open space over every floor and in every pit */
  segs.forEach((s, i) => {
    const { a, b, top } = at[i];
    if (s.k === 'rock') c.carve(a, b, top - HEAD, top - 1);
    if (s.k === 'gate') c.carve(a, b, top - HEAD, top - 1);
    if (s.k === 'gap' || s.k === 'brittle' || s.k === 'float' || s.k === 'bridge') c.carve(a, b, Math.min(top, at[i + 1]?.top ?? top) - HEAD, top + PIT - 1);
    if (s.k === 'spring') c.carve(a, b, Math.min(top, at[i + 1]?.top ?? top) - HEAD - 2, top + PIT - 1);
    if (s.k === 'shaft') c.carve(a, b, top - s.h - HEAD, top - 1);
    if (s.k === 'drop') c.carve(a, b, at[i - 1].top - HEAD, top - 1);
  });
  /* pass 2: walls, pieces, hazards, marks */
  segs.forEach((s, i) => {
    const { a, b, top } = at[i];
    const prev = at[i - 1], next = at[i + 1];
    if (s.k === 'rock') {
      if (s.ice) c.fill(a, b, top - 1, top - 1, 'i');
      /* (after a chimney the way out lands past the middle: two from the end there) */
      if (s.cp) c.put('c', [segs[i - 1]?.k === 'shaft' ? b - 2 : a + Math.floor(s.n / 2), top - 1]);
    }
    if (s.k === 'gap' || s.k === 'brittle' || s.k === 'spring' || s.k === 'float' || s.k === 'bridge') c.spikes(a, b, top + PIT);
    if (s.k === 'bridge') c.fill(a, b, top, top, s.ph ? 'T' : 't');
    if (s.k === 'gate') c.fill(a, b, top - HEAD, top - 1, s.ph ? 'T' : 't');
    if (s.k === 'spring') {
      c.springs(a - 1 - (s.lip ?? 0), a - 1 - (s.lip ?? 0), prev.top - 1, s.sk !== undefined ? { k: s.sk } : {});
      if (s.tip) c.put('*', [next.a, next.top - 1]);
      c.chevron(a + s.n / 2, Math.min(top, next.top) - 3.5, 1, -1, '#ffd36a');
    }
    if (s.k === 'float') {
      const y0 = Math.min(top, next.top) - HEAD;
      if (s.roof) {
        c.rock(a - 1, b + 1, y0, top - s.roof - 1);
        c.spikes(a - 1, b + 1, top - s.roof);
      }
      c.zone(a, b, s.roof ? top - s.roof + 1 : y0, top + PIT - 1, ':', s.lg ?? 0.35);
      c.chevron(a + s.n / 2, Math.min(top, next.top) - 2.5, 1, 0, '#9fd8ff');
    }
    if (s.k === 'gap') {
      if (s.tip) c.put('*', [a - 1, prev.top - 1]);
      /* (rock over the spiked roof up to the headroom's top: a low ceiling, not a bar in the air) */
      if (s.roof) {
        c.rock(a - 1, b + 1, Math.min(top, next.top) - HEAD, top - s.roof - 1);
        c.spikes(a - 1, b + 1, top - s.roof);
      }
      if (!s.roof) c.chevron(a + s.n / 2, Math.min(top, next.top) - 4.5, 1, (s.rise ?? 0) > 1 ? -1 : 0, '#ffd36a');
    }
    if (s.k === 'brittle') {
      c.fill(a, b, top, top, '÷');
      for (let x = a; x <= b; x++) traps[`${x},${top}`] = { brittle: true, single: true, warn: s.warn ?? 0.8, off: 2.2 };
    }
    if (s.k === 'shaft') {
      /* the left wall hangs from the shaft's top to three rows over the floor (roll in under it) */
      c.rock(a, a, top - s.h - HEAD, top - 4);
      c.chevron(a + 3, top - 6, 0, -1, '#ffd36a');
    }
    if (s.k === 'drop') {
      if (s.ice) c.fill(a, b, top - 1, top - 1, 'i');
      if (s.patch) c.spikes(a + s.patch[0], a + s.patch[1], top - 1);
      c.chevron(a + 1.5, prev.top - 3, 0, 1, '#7fe08a');
    }
  });
  const s0 = at[0];
  c.spawns(s0.a + 2, s0.top - 1);
  const end = at[at.length - 1];
  c.goal(end.b - 4, end.top - 2.5, 4, 5);
  c.ell(end.b - 4, end.top - 2.5, 8, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  c.chevron(s0.a + 15, s0.top - 3, 1, 0, '#7fe08a');
  sky(c, look.sky);
  const def = c.done({ id: look.id, name: look.name, description: look.description, trim: look.trim });
  return withDecor(Object.keys(traps).length ? { ...def, traps } : def, look.decor);
}
