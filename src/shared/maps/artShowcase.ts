/* Lab: Map art (Sandbox "Test lab" group and its "Try new stuff" row): a small capture the flag map dressed in map art
   (shared/mapArt.ts) of every kind: floor paint cut by the walls (team halves, a gradient sun, striped and dotted
   lanes), a multiply shade, markings over the pieces (glowing arrows with running dashes, sparkling stars, a pulsing
   ring, text that cycles colour, a freehand swirl with a shadow) and a faint sky of soft clouds drifting by.
   heavyArt() makes a much busier set for the FPS check (scripts/map-art-perf.mjs). */
import type { MapDef } from '../map';
import { encPts, piecesToP, q, type ArtItem, type ArtLayer, type MapArt, type Pt } from '../mapArt';

const W = 44, H = 24;

function tiles(): string[] {
  const g: string[][] = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (y === 0 || y === H - 1 || x === 0 || x === W - 1 ? '#' : '.')));
  const set = (x: number, y: number, c: string) => (g[y][x] = c);
  const box = (x0: number, y0: number, x1: number, y1: number, c = '#') => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, c); };
  /* bases */
  set(4, 12, 'R'); set(3, 10, 'r'); set(3, 14, 'r'); set(5, 9, 'r');
  set(W - 5, 12, 'B'); set(W - 4, 10, 'b'); set(W - 4, 14, 'b'); set(W - 6, 9, 'b');
  /* pillars and walls the floor paint has to go round */
  for (const [x, y] of [[10, 5], [10, 18], [33, 5], [33, 18]]) box(x, y, x + 1, y + 1);
  box(16, 3, 16, 8); box(27, 3, 27, 8); box(16, 15, 16, 20); box(27, 15, 27, 20);
  set(16, 9, '3'); set(27, 9, '1'); set(16, 14, '9'); set(27, 14, '7');
  /* some pieces to see art under and over */
  set(21, 4, 'o'); set(22, 19, 'o'); set(13, 12, '*'); set(30, 11, '*'); set(21, 12, '%'); set(22, 11, '@');
  return g.map((r) => r.join(''));
}

/* ---------- little builders ---------- */
const rect = (x: number, y: number, w: number, h: number, o: Partial<ArtItem> = {}): ArtItem => ({ k: 'rect', x: q(x + w / 2), y: q(y + h / 2), p: [q(w), q(h)], ...o });
const ell = (cx: number, cy: number, w: number, h: number, o: Partial<ArtItem> = {}): ArtItem => ({ k: 'ell', x: q(cx), y: q(cy), p: [q(w), q(h)], ...o });
function path(pts: Pt[], o: Partial<ArtItem> = {}): ArtItem {
  const [ox, oy] = pts[0];
  return { k: 'path', x: q(ox), y: q(oy), p: encPts(pts.map(([x, y]) => [x - ox, y - oy] as Pt)), ...o };
}
function star(cx: number, cy: number, r: number, o: Partial<ArtItem> = {}): ArtItem {
  const pts: Pt[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
    pts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
  }
  return { k: 'path', x: q(cx), y: q(cy), p: encPts(pts), z: 1, ...o };
}
/* letters from the editor's basic stroke font (5 by 6 cells), for text stored as strokes */
const LETTERS: Record<string, string> = {
  A: '0,6 0,2 2,0 4,2 4,6|0,3.5 4,3.5', M: '0,6 0,0 2,3 4,0 4,6', P: '0,6 0,0 3,0 4,1 4,2 3,3 0,3',
  R: '0,6 0,0 3,0 4,1 4,2 3,3 0,3|2,3 4,6', T: '0,0 4,0|2,0 2,6',
};
function text(s: string, cx: number, cy: number, z: number, o: Partial<ArtItem> = {}): ArtItem {
  const k = z / 6, adv = 5.2 * k;
  const width = s.length * adv - 1.2 * k;
  const pieces: Pt[][] = [];
  [...s].forEach((c, i) => {
    for (const st of (LETTERS[c] ?? '').split('|').filter(Boolean)) {
      pieces.push(st.split(' ').map((pq) => { const [x, y] = pq.split(',').map(Number); return [i * adv + x * k - width / 2, y * k - z / 2] as Pt; }));
    }
  });
  return { k: 'path', x: q(cx), y: q(cy), ...piecesToP(pieces), txt: { s, f: 'basic', z }, ...o };
}

function showcaseArt(): MapArt {
  const floor: ArtLayer = {
    id: 'afloor', name: 'Floor paint', at: 'under', op: 0.9,
    items: [
      rect(1, 1, 20.5, 22, { f: '#ff5a5a', o: 0.16 }),
      rect(22.5, 1, 20.5, 22, { f: '#4aa3ff', o: 0.16 }),
      ell(22, 12, 9, 9, { f: '#ffd23f', fp: { g: 'rad', c2: '#ff6a00' }, o: 0.45 }),
      rect(6, 11, 32, 2, { f: '#ffffff', o: 0.12, fp: { pat: 'stripes', pc: '#ffffff', ps: 16 } }),
      rect(1.5, 1.5, 7, 5, { f: '#ff8a8a', o: 0.3, fp: { pat: 'dots', pc: '#ffffff', ps: 12 }, cr: 16 }),
      rect(35.5, 17.5, 7, 5, { f: '#8ac4ff', o: 0.3, fp: { pat: 'dots', pc: '#ffffff', ps: 12 }, cr: 16 }),
      rect(35.5, 1.5, 7, 5, { f: '#203050', o: 0.35, fp: { pat: 'noise', pc: '#9fd8ff', ps: 24 } }),
      rect(1.5, 17.5, 7, 5, { f: '#402020', o: 0.35, fp: { pat: 'noise', pc: '#ffb0a0', ps: 24 } }),
    ],
  };
  const shade: ArtLayer = {
    id: 'ashade', name: 'Shade', at: 'under', bl: 'multiply',
    items: [
      rect(0, 0, W, H, { f: '#ffffff', fp: { g: 'rad', c2: '#80869e' } }),
    ],
  };
  const marks: ArtLayer = {
    id: 'amarks', name: 'Markings', at: 'over',
    items: [
      path([[17.5, 12], [9, 12]], { c: '#ffd23f', w: 6, ah: 1, fx: { glow: 10, an: 'scroll', sp: 2 } }),
      path([[26.5, 12], [35, 12]], { c: '#ffd23f', w: 6, ah: 1, fx: { glow: 10, an: 'scroll', sp: 2 } }),
      star(13, 4, 0.9, { f: '#fff3a0', c: '#ffb800', w: 2, fx: { glow: 12, gc: '#ffd23f', an: 'sparkle' } }),
      star(31, 20, 0.9, { f: '#fff3a0', c: '#ffb800', w: 2, fx: { glow: 12, gc: '#ffd23f', an: 'sparkle' } }),
      ell(22, 12, 4.4, 4.4, { c: '#ffffff', w: 3, fx: { glow: 8, an: 'pulse', sp: 2 } }),
      text('MAP ART', 22, 2.6, 1.2, { c: '#7cf3ff', w: 5, fx: { glow: 10, an: 'cycle', sp: 2 } }),
      path([[6, 20], [7, 18.6], [8.6, 18.4], [9.2, 19.8], [8.2, 21], [6.8, 20.6], [7.2, 19.6], [8, 19.7]], { c: '#c7a6ff', w: 5, sm: 1, fx: { sh: 6 } }),
      path([[38, 3.5], [36.6, 4.6], [37.6, 6], [39.4, 5.4], [40.2, 3.8]], { c: '#9dffb0', w: 5, sm: 1, fx: { sh: 6 } }),
      rect(19.6, 18.1, 4.8, 1.8, { c: '#ffffff', w: 2, f: '#203a6a', cr: 12, fp: { g: 'lin', c2: '#6a2050', ga: 0 }, fx: { sh: 5 } }),
    ],
  };
  const sky: ArtLayer = {
    id: 'asky', name: 'Sky', at: 'sky', op: 0.3, fx: { an: 'scroll', sp: 1 },
    items: [
      ell(8, 6, 7, 2.6, { f: '#ffffff', fx: { blur: 10 } }),
      ell(11, 5.2, 4, 2.2, { f: '#ffffff', fx: { blur: 10 } }),
      ell(30, 17, 8, 2.8, { f: '#ffffff', fx: { blur: 10 } }),
      ell(33.5, 16, 4.5, 2.4, { f: '#ffffff', fx: { blur: 10 } }),
      ell(20, 9, 5, 1.8, { f: '#ffffff', fx: { blur: 8 } }),
    ],
  };
  return { layers: [floor, shade, marks, sky] };
}

export const LAB_ART: MapDef = {
  id: 'lab-art',
  name: 'Lab: Map art',
  author: 'TagBalls',
  mode: 'ctf',
  description: 'Map art in layers: floor paint cut by walls, glowing markings, animations and a faint sky. Looks only.',
  tiles: tiles(),
  signs: { '6,12': 'Map art is looks only. Draw your own with the editor’s Map art tool (Shift+B).' },
  art: showcaseArt(),
};

