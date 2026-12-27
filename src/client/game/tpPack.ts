import { TP_PACK_BY_ID, respawnLook, tpPackUrl } from '../../shared/tpPacks';
import { NEUTRAL_SPEED, diagHalfOutside, isDiagChar, tileOutline, type ParsedMap, type PortalKind } from '../../shared/map';
import { TEAM_BLUE, TEAM_RED } from '../../shared/constants';
import { CELL, FULL_QUARTERS, quarterAt, wallQuarters, type CellName } from './tpTiles';

const SHEETS = ['tiles', 'speedpad', 'speedpadred', 'speedpadblue', 'portal', 'splats'] as const;
type Sheet = (typeof SHEETS)[number];

export interface TpSheets {
  id: string;
  img: Record<Sheet, HTMLImageElement>;
  cuts: Map<string, HTMLCanvasElement>;
  walls: WeakMap<ParsedMap, Int16Array>;
}

const ready = new Map<string, TpSheets>();
const started = new Set<string>();

/* Starts loading a pack's sheets (once). */
export function loadTpPack(id: string) {
  const p = TP_PACK_BY_ID[id];
  if (!p || started.has(id) || typeof Image === 'undefined') return;
  started.add(id);
  const one = (s: Sheet) =>
    new Promise<HTMLImageElement>((ok, fail) => {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => ok(im);
      im.onerror = fail;
      im.src = tpPackUrl(p, `${s}.png`);
    });
  Promise.all(SHEETS.map(one))
    .then((imgs) => ready.set(id, { id, img: Object.fromEntries(SHEETS.map((s, i) => [s, imgs[i]])) as Record<Sheet, HTMLImageElement>, cuts: new Map(), walls: new WeakMap() }))
    /* offline or blocked: keep the code drawing, and try again next time it's picked */
    .catch(() => started.delete(id));
}

/* the pack's sheets once they're loaded, else null */
export const tpSheets = (id: string) => ready.get(id) ?? null;

/* team: the cut is a team's sprite (its ball, flags, tiles, end zone, gate, pads, splats), recolored to the color vision
   preset's team color while one is on (setTpTeamTint) */
function cut(P: TpSheets, sheet: Sheet, sx: number, sy: number, size: number, team = 0) {
  const k = `${sheet}:${sx},${sy},${size}`;
  let c = P.cuts.get(k);
  if (!c) {
    c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d')!.drawImage(P.img[sheet], sx, sy, size, size, 0, 0, size, size);
    P.cuts.set(k, c);
  }
  if (tint && (team === TEAM_RED || team === TEAM_BLUE)) {
    const tk = `${k}|${tint.key}`;
    let t = P.cuts.get(tk);
    if (!t) P.cuts.set(tk, (t = recolor(c, team, team === TEAM_RED ? tint.red : tint.blue)));
    return t;
  }
  return c;
}
const RED_CELLS = new Set<CellName>(['redBall', 'redFlag', 'redFlagTaken', 'redTile', 'redEnd', 'gateRed']);
const BLUE_CELLS = new Set<CellName>(['blueBall', 'blueFlag', 'blueFlagTaken', 'blueTile', 'blueEnd', 'gateBlue']);
const cellTeam = (name: CellName) => (RED_CELLS.has(name) ? TEAM_RED : BLUE_CELLS.has(name) ? TEAM_BLUE : 0);
const sheetTeam = (sheet: Sheet) => (sheet === 'speedpadred' ? TEAM_RED : sheet === 'speedpadblue' ? TEAM_BLUE : 0);
const cell = (P: TpSheets, name: CellName) => cut(P, 'tiles', CELL[name][0] * 40, CELL[name][1] * 40, 40, cellTeam(name));
const frame = (P: TpSheets, sheet: Sheet, i: number) => cut(P, sheet, i * 40, 0, 40, sheetTeam(sheet));

/* ---------- color vision (lib/colorVision.ts) ---------- */

let tint: { key: string; red: string; blue: string } | null = null;
/* the team colors a color vision preset draws with (render.ts setPack); null: the pack's own sprites */
export function setTpTeamTint(t: { key: string; red: string; blue: string } | null) {
  tint = t;
}
const hsl = (r: number, g: number, b: number): [number, number, number] => {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
};
const rgb = (h: number, s: number, l: number): [number, number, number] => {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
};
/* A team sprite in another team color: each colored pixel of the team's hue (red: within 50 degrees of red; blue: 170 to
   280) takes the target's hue, and the sprite's colored pixels as a whole move to the target's lightness, so its own
   shading, highlights and outlines stay. Grey, white and black pixels are left alone. Once per sprite and preset. */
function recolor(src: HTMLCanvasElement, team: number, to: string) {
  const n = src.width, out = document.createElement('canvas');
  out.width = out.height = n;
  const g = out.getContext('2d')!;
  g.drawImage(src, 0, 0);
  let img: ImageData;
  try {
    img = g.getImageData(0, 0, n, n);
  } catch {
    return src;
  }
  recolorPixels(img.data, team, to);
  g.putImageData(img, 0, 0);
  return out;
}
/* (the pixel work alone, no DOM: scripts/color-vision-test.ts) */
function recolorPixels(a: Uint8ClampedArray, team: number, to: string) {
  const t = [1, 3, 5].map((i) => parseInt(to.slice(i, i + 2), 16) / 255);
  const [th, ts, tl] = hsl(t[0], t[1], t[2]);
  const ours = (h: number) => (team === TEAM_RED ? h >= 310 || h <= 50 : h >= 170 && h <= 280);
  let sum = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] < 16) continue;
    const [h, s, l] = hsl(a[i] / 255, a[i + 1] / 255, a[i + 2] / 255);
    if (s > 0.18 && ours(h)) (sum += l), n++;
  }
  if (!n) return;
  const dl = tl - sum / n;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] < 16) continue;
    const [h, s, l] = hsl(a[i] / 255, a[i + 1] / 255, a[i + 2] / 255);
    if (s <= 0.18 || !ours(h)) continue;
    const [r, gg, b] = rgb(th, Math.min(1, (s + ts) / 2), Math.min(1, Math.max(0, l + dl)));
    a[i] = r;
    a[i + 1] = gg;
    a[i + 2] = b;
  }
}
/* animated tiles step at about 6 frames a second, like the packs were drawn for */
const step = (t: number) => Math.floor(t * 6) % 4;

/* a sprite over the tile centred at (x, y) */
function put(g: CanvasRenderingContext2D, c: HTMLCanvasElement, x: number, y: number, alpha = 1) {
  if (alpha < 1) g.globalAlpha = alpha;
  g.drawImage(c, x - 0.5, y - 0.5, 1, 1);
  if (alpha < 1) g.globalAlpha = 1;
}

const TP_CRISP = { on: true };
const crispMemo = new WeakMap<HTMLCanvasElement, Map<number, HTMLCanvasElement>>();
function crispCopy(src: HTMLCanvasElement, px: number) {
  let m = crispMemo.get(src);
  if (!m) crispMemo.set(src, (m = new Map()));
  let c = m.get(px);
  if (!c) {
    c = document.createElement('canvas');
    c.width = c.height = px;
    const g = c.getContext('2d')!;
    const whole = px >= src.width && px % src.width === 0;
    g.imageSmoothingEnabled = !whole;
    if (!whole) g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, px, px);
    if (m.size > 6) m.delete(m.keys().next().value!);
    m.set(px, c);
  }
  return c;
}
/* the cell `c` (n source px across, n / 40 tiles) with its top left at (x, y) tiles, sharp; false: the canvas is turned
   or too small, the caller draws it as before */
function putSharp(g: CanvasRenderingContext2D, c: HTMLCanvasElement, x: number, y: number, alpha = 1) {
  if (!TP_CRISP.on || typeof g.getTransform !== 'function') return false;
  const t = g.getTransform();
  if (t.b || t.c || t.a < 4 || Math.abs(t.a - t.d) > 1e-6) return false;
  const px = Math.round((t.a * c.width) / 40);
  if (px < 2) return false;
  const k = crispCopy(c, px);
  const dx = Math.round(t.a * x + t.e), dy = Math.round(t.d * y + t.f);
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (alpha < 1) g.globalAlpha *= alpha;
  g.drawImage(k, dx, dy);
  g.restore();
  return true;
}
/* put(), sharp where it can be */
function putFlag(g: CanvasRenderingContext2D, c: HTMLCanvasElement, x: number, y: number, alpha = 1) {
  if (!putSharp(g, c, x - 0.5, y - 0.5, alpha)) put(g, c, x, y, alpha);
}

/* A cooling feature, the packs' way: the resting look, fading as the ready look sweeps back in clockwise from the top. */
/* A blinking pack's tile (respawnLook 'blink') is lit at this moment of its last second: lit, off, lit, off, lit, a
   fifth of a second each, counted from the respawn so every pad blinks alike (2.5 a second, under the 3 a second flash
   limit). still (Fewer effects, Reduce motion): lit for that second, no blinking. left: seconds until it's back. */
const BLINK_LAST = 1;
const blinkLit = (left: number, still: boolean) => left > 0 && left <= BLINK_LAST && (still || Math.floor(left * 5) % 2 === 0);

/* a used piece coming back: the pack's used sprite at full strength, as the classic game shows it for the whole wait
, and over it the live one, swept back in a circle at three quarters (ring, the classic "pizza" look)
   or blinking in the last second (blink) */
function cooling(g: CanvasRenderingContext2D, P: TpSheets, rest: HTMLCanvasElement, live: HTMLCanvasElement, x: number, y: number, k: number, left: number, still: boolean) {
  put(g, rest, x, y);
  backIn(g, P, live, x, y, k, left, still);
}
/* cooling's live sprite coming back over whatever is drawn */
function backIn(g: CanvasRenderingContext2D, P: TpSheets, live: HTMLCanvasElement, x: number, y: number, k: number, left: number, still: boolean) {
  if (k <= 0) return;
  if (respawnLook(P.id) === 'blink') {
    if (blinkLit(left, still)) put(g, live, x, y, 0.75);
    return;
  }
  g.save();
  g.beginPath();
  g.moveTo(x, y);
  g.arc(x, y, 0.75, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, k));
  g.closePath();
  g.clip();
  put(g, live, x, y, 0.75);
  g.restore();
}

/* ---------- the map layer ---------- */

const FLOOR: Record<string, CellName> = { '(': 'redTile', ')': 'blueTile', [NEUTRAL_SPEED]: 'yellowTile', '[': 'redEnd', ']': 'blueEnd' };
/* the floor under a tile: team tiles and end zones have their own */
export function tpFloor(g: CanvasRenderingContext2D, P: TpSheets, c: string, x: number, y: number) {
  g.drawImage(cell(P, FLOOR[c] ?? 'floor'), x, y, 1, 1);
}

/* Walls and corner pieces in the region, pieced together from the pack's quarters. Walls sit on black, as the packs
 were drawn over it; a corner piece's open half shows the floor already drawn under it. */
export function tpWalls(g: CanvasRenderingContext2D, P: TpSheets, m: ParsedMap, X0: number, Y0: number, X1: number, Y1: number) {
  let q = P.walls.get(m);
  if (!q) P.walls.set(m, (q = wallQuarters(m)));
  g.fillStyle = '#000';
  for (let y = Y0; y < Y1; y++) {
    for (let x = X0; x < X1; x++) {
      const c = m.grid[y][x];
      const solid = c === '#' || c === '=' || c === '~' || c === '&' || c === '$';
      /* (curved pieces and drawn walls are drawn from their own shapes) */
      if ((!solid && !isDiagChar(c)) || m.cover?.[y * m.w + x]) continue;
      if (solid) g.fillRect(x, y, 1, 1);
      const i = (y * m.w + x) * 4;
      const t = wallTile(P, c, q[i], q[i + 1], q[i + 2], q[i + 3]);
      /* walls of a material: the pack's own wall, joined up like any other, in its colors */
      const mt = m.mat[y * m.w + x];
      /* a corner piece whose open half is outside the map: only its wall half (wallHalfOf) */
      const art = mt === 1 ? rubberOf(P, t) : mt === 2 ? cushionOf(P, t) : mt === 3 || mt === 4 ? stickyOf(P, t, mt === 4) : t;
      g.drawImage(!solid && diagHalfOutside(m, x, y) ? wallHalfOf(P, art, c) : art, x, y, 1, 1);
    }
  }
}

/* one wall tile from its four quarters, cached by them */
function wallTile(P: TpSheets, c: string, a: number, b: number, d: number, e: number) {
  const solid = c === '#' || c === '=' || c === '~' || c === '&' || c === '$';
  const k = `w:${solid ? '#' : c}:${a},${b},${d},${e}`;
  let t = P.cuts.get(k);
  if (t) return t;
  t = document.createElement('canvas');
  t.width = t.height = 40;
  const g = t.getContext('2d')!;
  [a, b, d, e].forEach((qq, n) => {
    const ox = n === 1 || n === 2 ? 20 : 0, oy = n >= 2 ? 20 : 0;
    if (qq >= 0) {
      const [qx, qy] = quarterAt(qq);
      g.drawImage(P.img.tiles, qx * 20, qy * 20, 20, 20, ox, oy, 20, 20);
      return;
    }
    /* a quarter the format has no piece for: wall from deep inside, cut to the tile's shape */
    const [fx, fy] = quarterAt(FULL_QUARTERS[n]);
    const poly = tileOutline(solid ? '#' : c, 0, 0)!;
    g.save();
    g.beginPath();
    g.moveTo(poly[0][0] * 40, poly[0][1] * 40);
    for (const p of poly.slice(1)) g.lineTo(p[0] * 40, p[1] * 40);
    g.closePath();
    g.clip();
    g.drawImage(P.img.tiles, fx * 20, fy * 20, 20, 20, ox, oy, 20, 20);
    g.restore();
  });
  P.cuts.set(k, t);
  return t;
}

/* ---------- tiles the packs have no sprite for, made from their own ---------- */

/* a 40 px tile drawn once per pack and kept with its cuts */
function made(P: TpSheets, key: string, draw: (g: CanvasRenderingContext2D) => void) {
  let c = P.cuts.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = c.height = 40;
    draw(c.getContext('2d')!);
    P.cuts.set(key, c);
  }
  return c;
}
/* a canvas recolored toward a hue (keeping the pack's light and shade), and laid over with a wash of it */
function tinted(src: HTMLCanvasElement, color: string, wash: number) {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const g = c.getContext('2d')!;
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = 'color';
  g.fillStyle = color;
  g.fillRect(0, 0, c.width, c.height);
  if (wash > 0) {
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = wash;
    g.fillRect(0, 0, c.width, c.height);
    g.globalAlpha = 1;
  }
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(src, 0, 0);
  return c;
}
function tintedArt(src: HTMLCanvasElement, floor: HTMLCanvasElement, color: string, wash: number) {
  const c = tinted(src, color, wash);
  const w = src.width, h = src.height;
  const s = src.getContext('2d', { willReadFrequently: true })?.getImageData(0, 0, w, h).data;
  if (!s) return c;
  const f = document.createElement('canvas');
  f.width = w;
  f.height = h;
  f.getContext('2d')!.drawImage(floor, 0, 0, w, h);
  const fl = f.getContext('2d')!.getImageData(0, 0, w, h).data;
  const g = c.getContext('2d')!, img = g.getImageData(0, 0, w, h), o = img.data;
  for (let i = 0; i < o.length; i += 4) {
    if (s[i + 3] < 255 || fl[i + 3] < 255) continue;
    const d = Math.abs(s[i] - fl[i]) + Math.abs(s[i + 1] - fl[i + 1]) + Math.abs(s[i + 2] - fl[i + 2]);
    const k = Math.min(1, Math.max(0, (d - 40) / 32));
    if (k === 1) continue;
    for (let j = 0; j < 3; j++) o[i + j] = Math.round(s[i + j] + (o[i + j] - s[i + j]) * k);
  }
  g.putImageData(img, 0, 0);
  return c;
}
const keyOf = new WeakMap<HTMLCanvasElement, string>();
let tileN = 0;
const idOf = (c: HTMLCanvasElement) => {
  let k = keyOf.get(c);
  if (!k) keyOf.set(c, (k = String(tileN++)));
  return k;
};
function wallHalfOf(P: TpSheets, art: HTMLCanvasElement, c: string) {
  const k = `half:${c}:${idOf(art)}`;
  let o = P.cuts.get(k);
  if (o) return o;
  const poly = tileOutline(c, 0, 0);
  if (!poly) return art;
  o = document.createElement('canvas');
  o.width = art.width;
  o.height = art.height;
  const g = o.getContext('2d')!;
  g.drawImage(art, 0, 0);
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = '#000';
  g.beginPath();
  g.rect(0, 0, o.width, o.height);
  g.moveTo(poly[0][0] * o.width, poly[0][1] * o.height);
  for (const p of poly.slice(1)) g.lineTo(p[0] * o.width, p[1] * o.height);
  g.closePath();
  g.fill('evenodd');
  P.cuts.set(k, o);
  return o;
}
/* rubber: the wall tinted purple */
function rubberOf(P: TpSheets, wall: HTMLCanvasElement) {
  const k = `rub:${idOf(wall)}`;
  let c = P.cuts.get(k);
  if (!c) P.cuts.set(k, (c = tinted(wall, '#8b5cf6', 0.12)));
  return c;
}
/* cushion: the wall tinted teal, with a soft padded pillow and a tuft on it */
function cushionOf(P: TpSheets, wall: HTMLCanvasElement) {
  const k = `cush:${idOf(wall)}`;
  let c = P.cuts.get(k);
  if (!c) {
    c = tinted(wall, '#2fb3a6', 0.1);
    const g = c.getContext('2d')!;
    g.globalCompositeOperation = 'source-atop';
    const pad = g.createRadialGradient(17, 15, 2, 20, 20, 24);
    pad.addColorStop(0, 'rgba(220,255,248,0.55)');
    pad.addColorStop(1, 'rgba(220,255,248,0)');
    g.fillStyle = pad;
    g.beginPath();
    g.roundRect(4, 4, 32, 32, 11);
    g.fill();
    g.strokeStyle = 'rgba(10,50,48,0.45)';
    g.lineWidth = 1.4;
    g.setLineDash([2.5, 2]);
    g.beginPath();
    g.roundRect(5, 5, 30, 30, 10);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = 'rgba(10,50,48,0.6)';
    g.beginPath();
    g.arc(20, 20, 2.2, 0, Math.PI * 2);
    g.fill();
    P.cuts.set(k, c);
  }
  return c;
}
/* sticky walls: the wall tinted amber with a wet gloss; the slick one paler, with bands running down */
function stickyOf(P: TpSheets, wall: HTMLCanvasElement, slick: boolean) {
  const k = `stick${slick ? 's' : ''}:${idOf(wall)}`;
  let c = P.cuts.get(k);
  if (!c) {
    c = tinted(wall, slick ? '#f0c070' : '#e08a1e', slick ? 0.4 : 0.3);
    const g = c.getContext('2d')!;
    g.globalCompositeOperation = 'source-atop';
    if (slick) {
      g.fillStyle = 'rgba(255,255,255,0.25)';
      for (const bx of [7, 20, 33]) g.fillRect(bx - 2.5, 0, 5, 40);
    }
    g.fillStyle = 'rgba(255,255,255,0.4)';
    g.beginPath();
    g.ellipse(13, 10, 7, 3, -0.4, 0, Math.PI * 2);
    g.fill();
    P.cuts.set(k, c);
  }
  return c;
}
/* a wall block on its own, edged all round, in the pack's wall pieces */
export function tpLoneWall(P: TpSheets) {
  return made(P, 'lone', (g) => {
    const q = wallQuarters({ grid: [['.', '.', '.'], ['.', '#', '.'], ['.', '.', '.']], w: 3, h: 3 });
    g.drawImage(wallTile(P, '#', q[16], q[17], q[18], q[19]), 0, 0);
  });
}
/* ice: the pack's floor under a cool glaze, with frosted streaks */
export function tpIce(P: TpSheets) {
  return made(P, 'ice', (g) => {
    g.drawImage(cell(P, 'floor'), 0, 0);
    g.globalCompositeOperation = 'color';
    g.fillStyle = '#7cc4f0';
    g.fillRect(0, 0, 40, 40);
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(200,236,255,0.35)';
    g.fillRect(0, 0, 40, 40);
    g.strokeStyle = 'rgba(255,255,255,0.75)';
    g.lineWidth = 1.6;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(6, 30); g.lineTo(22, 14);
    g.moveTo(18, 36); g.lineTo(34, 20);
    g.stroke();
  });
}
/* mud: the pack's floor stained brown, with wet clumps */
export function tpMud(P: TpSheets) {
  return made(P, 'mud', (g) => {
    g.drawImage(cell(P, 'floor'), 0, 0);
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = '#9a6a3c';
    g.fillRect(0, 0, 40, 40);
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(70,42,20,0.55)';
    for (const [x, y, rx, ry, a] of [[11, 12, 5, 3, 0.4], [27, 24, 6, 3.5, 2], [15, 31, 4, 2.5, 1]]) {
      g.beginPath();
      g.ellipse(x, y, rx, ry, a, 0, Math.PI * 2);
      g.fill();
    }
  });
}
/* shock floor: the pack's floor darkened to violet, a forked yellow bolt across it */
export function tpShock(P: TpSheets) {
  return made(P, 'shock', (g) => {
    g.drawImage(cell(P, 'floor'), 0, 0);
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = '#5a48b8';
    g.fillRect(0, 0, 40, 40);
    g.globalCompositeOperation = 'source-over';
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const [col, w] of [['rgba(255,225,74,0.3)', 6], ['#ffe14a', 2]] as const) {
      g.strokeStyle = col;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(3, 25); g.lineTo(13, 14); g.lineTo(18, 24); g.lineTo(28, 11); g.lineTo(37, 18);
      g.moveTo(18, 24); g.lineTo(23, 32);
      g.stroke();
    }
  });
}
/* a conveyor belt's bed: the pack's floor, sunk and darkened (render.ts runs its chevrons over it) */
export function tpBelt(P: TpSheets) {
  return made(P, 'belt', (g) => {
    g.drawImage(cell(P, 'floor'), 0, 0);
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = '#4a4f5c';
    g.fillRect(0, 0, 40, 40);
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(0, 0, 40, 3);
    g.fillRect(0, 37, 40, 3);
  });
}
/* a timed door, shut: a block of the pack's wall with amber warning stripes */
export function tpDoorShut(P: TpSheets) {
  return made(P, 'door', (g) => {
    g.drawImage(tpLoneWall(P), 0, 0);
    g.save();
    g.beginPath();
    g.rect(5, 5, 30, 30);
    g.clip();
    g.strokeStyle = 'rgba(245,176,65,0.7)';
    g.lineWidth = 4;
    g.beginPath();
    for (let k = -40; k <= 40; k += 12) { g.moveTo(k, 40); g.lineTo(k + 40, 0); }
    g.stroke();
    g.restore();
  });
}
/* a bumper: the pack's button, ringed hot pink */
export function tpBumper(P: TpSheets) {
  return made(P, 'bumper', (g) => {
    g.drawImage(cell(P, 'button'), 0, 0);
    g.strokeStyle = '#ff4fa3';
    g.lineWidth = 4;
    g.beginPath();
    g.arc(20, 20, 16, 0, Math.PI * 2);
    g.stroke();
  });
}
/* a black hole: the pack's resting portal, burnt dark, around a black core */
export function tpHole(P: TpSheets) {
  return made(P, 'hole', (g) => {
    g.drawImage(frame(P, 'portal', 4), 0, 0);
    g.globalCompositeOperation = 'color';
    g.fillStyle = '#ff8a3d';
    g.fillRect(0, 0, 40, 40);
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = '#6a4a7a';
    g.fillRect(0, 0, 40, 40);
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(frame(P, 'portal', 4), 0, 0);
  });
}

export function tpSpike(g: CanvasRenderingContext2D, P: TpSheets, x: number, y: number) {
  put(g, cell(P, 'spike'), x, y);
}

/* ---------- features ---------- */

/* tint: green's and gold's pads (4-team games): the pack has no sprite for them, so the neutral pad gets a ring in the
   team's color */
export function tpBoost(g: CanvasRenderingContext2D, P: TpSheets, x: number, y: number, team: number, on: boolean, progress: number, t: number, tint?: string, left = Infinity, still = false) {
  const sheet: Sheet = team === TEAM_RED ? 'speedpadred' : team === TEAM_BLUE ? 'speedpadblue' : 'speedpad';
  if (on) put(g, frame(P, sheet, step(t)), x, y);
  else cooling(g, P, frame(P, sheet, 4), frame(P, sheet, 0), x, y, progress, left, still);
  if (!tint) return;
  g.save();
  g.strokeStyle = tint;
  g.globalAlpha *= on ? 0.95 : 0.5;
  g.lineWidth = 0.09;
  g.beginPath();
  g.arc(x + 0.5, y + 0.5, 0.42, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}

export function tpBomb(g: CanvasRenderingContext2D, P: TpSheets, x: number, y: number, on: boolean, progress: number, left = Infinity, still = false) {
  if (on) put(g, cell(P, 'bomb'), x, y);
  else cooling(g, P, cell(P, 'bombOff'), cell(P, 'bomb'), x, y, progress, left, still);
}

const PU: CellName[] = ['powerupEmpty', 'grip', 'blast', 'hunter'];
/* next: the kind coming back (1 to 3, the pack's own art), if known: the classic game shows it over the empty spot at
   a third (its "next powerup" mark), and that is what sweeps or blinks back in */
export function tpPowerup(g: CanvasRenderingContext2D, P: TpSheets, x: number, y: number, kind: number, progress: number, left = Infinity, still = false, next = 0) {
  if (kind > 0) return put(g, cell(P, PU[kind] ?? 'powerupEmpty'), x, y);
  const nx = next >= 1 && next <= 3 ? cell(P, PU[next]) : null;
  put(g, cell(P, 'powerupEmpty'), x, y);
  if (nx) put(g, nx, x, y, NEXT_ALPHA);
  backIn(g, P, nx ?? cell(P, 'powerupEmpty'), x, y, progress, left, still);
}
/* (the classic game's default powerup mark strength) */
const NEXT_ALPHA = 0.35;

const GATES: CellName[] = ['gateOff', 'gateAll', 'gateRed', 'gateBlue'];
/* (x, y): the gate's tile, top left */
export function tpGate(g: CanvasRenderingContext2D, P: TpSheets, x: number, y: number, s: number) {
  g.drawImage(cell(P, GATES[s] ?? 'gateOff'), x, y, 1, 1);
}

export function tpButton(g: CanvasRenderingContext2D, P: TpSheets, x: number, y: number, pressed: boolean) {
  const c = cell(P, 'button');
  const s = pressed ? 0.88 : 1;
  g.drawImage(c, x - s / 2, y - s / 2, s, s);
}

export function tpPortal(g: CanvasRenderingContext2D, P: TpSheets, x: number, y: number, on: boolean, kind: PortalKind, t: number, ink: string, tint?: string, k = 0, left = Infinity, still = false) {
  void ink;
  const fr = (fi: number) => (tint ? made(P, `portal-${tint}-${fi}`, (c) => c.drawImage(tintedArt(frame(P, 'portal', fi), cell(P, 'floor'), tint, 0.15), 0, 0)) : frame(P, 'portal', fi));
  if (kind === 'out') return put(g, fr(4), x, y);
  if (!on && k > 0) cooling(g, P, fr(4), fr(step(t)), x, y, k, left, still);
  else put(g, fr(on ? step(t) : 4), x, y);
}

/* A flag at home (size 1), or carried (render.ts asks for it beside the ball, smaller): carried flags sit up and to
 the right of the ball, where the packs expect them. alpha < 1 is a flag that's been taken: the pack's taken look. */
export function tpFlag(g: CanvasRenderingContext2D, P: TpSheets, x: number, y: number, team: number, alpha: number, size: number, bx = 0, by = 0, br = 0, outline = true) {
  const taken = alpha < 1;
  const name: CellName = team === TEAM_RED ? (taken ? 'redFlagTaken' : 'redFlag') : team === TEAM_BLUE ? (taken ? 'blueFlagTaken' : 'blueFlag') : taken ? 'flagTaken' : 'flag';
  if (size === 1) return putFlag(g, cell(P, name), x, y);
  /* carried: the pack's flag alone, at the classic game's spot and size from the ball's corner (TP_CARRY); off: a
     one-pixel dark outline round it (outlineOf), kept off the carrier's ball (bx, by, br: a clip round it), then the flag */
  const c = cell(P, name);
  if (TP_CARRY.on) {
    if (!putCarried(g, c, x, y)) g.drawImage(c, x - 0.3 + CARRY_X - 0.5, y + 0.42 + CARRY_Y - 0.5 - CARRY_K, CARRY_K, CARRY_K);
    return;
  }
  if (!outline) return putFlag(g, c, x + CARRY_DX, y + CARRY_DY);
  carryOutline(g, c, x, y, bx, by, br);
  putFlag(g, c, x + CARRY_DX, y + CARRY_DY);
}
/* (TP_CARRY off: the dark outline round a carried flag, kept off the carrier's ball) */
function carryOutline(g: CanvasRenderingContext2D, c: HTMLCanvasElement, x: number, y: number, bx: number, by: number, br: number) {
  const o = outlineOf(c);
  g.save();
  if (br > 0) {
    g.beginPath();
    g.rect(x - 3, y - 3, 6, 6);
    g.arc(bx, by, br + 1 / 40, 0, Math.PI * 2);
    g.clip('evenodd');
  }
  /* (sharp: the outline's copy one source pixel bigger each side, on the same whole pixels as the cell's) */
  if (!putSharpOutline(g, o, c, x + CARRY_DX - 0.5, y + CARRY_DY - 0.5)) g.drawImage(o, x + CARRY_DX - 0.5 - 1 / 40, y + CARRY_DY - 0.5 - 1 / 40, o.width / 40, o.width / 40);
  g.restore();
}
/* the outline `o` (the cell `c` and a source pixel each side) round where putSharp puts `c` with its top left at (x, y) */
function putSharpOutline(g: CanvasRenderingContext2D, o: HTMLCanvasElement, c: HTMLCanvasElement, x: number, y: number) {
  if (!TP_CRISP.on || typeof g.getTransform !== 'function') return false;
  const t = g.getTransform();
  if (t.b || t.c || t.a < 4 || Math.abs(t.a - t.d) > 1e-6) return false;
  const px = Math.round((t.a * c.width) / 40);
  if (px < 2) return false;
  const edge = Math.max(1, Math.round(t.a / 40));
  const k = crispCopy(o, px + 2 * edge);
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.drawImage(k, Math.round(t.a * x + t.e) - edge, Math.round(t.d * y + t.f) - edge);
  g.restore();
  return true;
}
/* A carried flag's cell, from the spot render.ts hands over (the ball's middle + (0.3, -0.42)) to where the classic game
   draws it: its 40 px cell's top left 13 px right of and 32 px above the ball's own cell's, so the flag's middle sits
   (0.325, -0.8) tiles from the ball's (it was (0.25, -0.75): 3 px left and 2 px low at 40 px a tile) */
const CARRY_DX = 0.025, CARRY_DY = -0.38;
const TP_CARRY = { on: true };
const CARRY_X = 13 / 40, CARRY_Y = 8 / 40, CARRY_K = 40 / 40;
/* the carried cell from the ball's whole-pixel corner (x, y: as render.ts hands it over); false: turned or too small */
function putCarried(g: CanvasRenderingContext2D, c: HTMLCanvasElement, x: number, y: number) {
  if (!TP_CRISP.on || typeof g.getTransform !== 'function') return false;
  const t = g.getTransform();
  if (t.b || t.c || t.a < 4 || Math.abs(t.a - t.d) > 1e-6) return false;
  const px = Math.round((t.a * c.width * CARRY_K) / 40);
  if (px < 2) return false;
  const cx = Math.round(t.a * (x - 0.3 - 0.5) + t.e), cy = Math.round(t.d * (y + 0.42 - 0.5) + t.f);
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.drawImage(crispCopy(c, px), cx + Math.round(t.a * CARRY_X), cy + Math.round(t.d * CARRY_Y) - px);
  g.restore();
  return true;
}

/* A cell's one-pixel dark outline alone (42 px: the cell and a pixel each side; clear where the cell draws), made once
   and kept by the cell: every clear pixel next to the flag's body turns dark. A pack's soft glow round its flag gets
   none. The art itself is never changed: the cell is drawn over it as it is. */
/* (render.ts CARRY_OUTLINE's color) */
const OUTLINE: [number, number, number, number] = [10, 12, 18, 224];
const outlines = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
function outlineOf(src: HTMLCanvasElement) {
  let c = outlines.get(src);
  if (!c) {
    const n = src.width, m = n + 2;
    let a: Uint8ClampedArray;
    /* (a sheet the page can't read back: no outline) */
    try {
      a = src.getContext('2d')!.getImageData(0, 0, n, n).data;
    } catch {
      a = new Uint8ClampedArray(n * n * 4);
    }
    const body = flagBody(a, n);
    const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && a[(y * n + x) * 4 + 3] >= 128;
    const inBody = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && body[y * n + x] === 1;
    c = document.createElement('canvas');
    c.width = c.height = m;
    const g = c.getContext('2d')!;
    const img = g.createImageData(m, m), o = img.data;
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) {
      const sx = x - 1, sy = y - 1;
      if (solid(sx, sy)) continue;
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1 && !near; dx++) near = inBody(sx + dx, sy + dy);
      if (near) o.set(OUTLINE, (y * m + x) * 4);
    }
    g.putImageData(img, 0, 0);
    outlines.set(src, c);
  }
  return c;
}

/* The flag's body in a cell's pixels (n by n, RGBA): 1 where a pixel at least half opaque belongs to the largest piece of
   such pixels joined edge to edge, or to a piece at least a quarter its size; 0 elsewhere. Many packs draw a dashed
   ring or specks round the flag's home in the same cell (Sniper Pack, Muscle's Cup, CamsPP, Crystal, Granata and nine
   more: every dash 1 to 7% of the flag's size); outlining those turned each dash into a dark blob round the carried flag
. Edge to edge (4-connected), so a dash that only touches the cloth at a corner stays
   apart. (scripts/tp-pieces-e2e.mjs checks the drawn outline) */
function flagBody(a: Uint8ClampedArray, n: number) {
  const id = new Int32Array(n * n).fill(-1), sizes: number[] = [], stack: number[] = [];
  for (let i = 0; i < n * n; i++) {
    if (id[i] >= 0 || a[i * 4 + 3] < 128) continue;
    const k = sizes.length;
    let size = 0;
    id[i] = k;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop()!, x = j % n, y = (j - x) / n;
      size++;
      for (const q of [x > 0 ? j - 1 : -1, x < n - 1 ? j + 1 : -1, y > 0 ? j - n : -1, y < n - 1 ? j + n : -1])
        if (q >= 0 && id[q] < 0 && a[q * 4 + 3] >= 128) (id[q] = k), stack.push(q);
    }
    sizes.push(size);
  }
  const big = Math.max(0, ...sizes), out = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) if (id[i] >= 0 && sizes[id[i]] * 4 >= big) out[i] = 1;
  return out;
}

const TP_SMOOTH_BALL = { on: true };
const smoothMemo = new WeakMap<HTMLCanvasElement, Map<number, HTMLCanvasElement>>();
function smoothCopy(src: HTMLCanvasElement, px: number) {
  let m = smoothMemo.get(src);
  if (!m) smoothMemo.set(src, (m = new Map()));
  let c = m.get(px);
  if (!c) {
    c = document.createElement('canvas');
    c.width = c.height = px;
    const g = c.getContext('2d')!;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, px, px);
    if (m.size > 6) m.delete(m.keys().next().value!);
    m.set(px, c);
  }
  return c;
}

/* A team ball, turned by `angle`. Returns false for anything that isn't red or blue. */
export function tpBall(g: CanvasRenderingContext2D, P: TpSheets, x: number, y: number, team: number, angle: number) {
  if (team !== TEAM_RED && team !== TEAM_BLUE) return false;
  const c = cell(P, team === TEAM_RED ? 'redBall' : 'blueBall');
  if (TP_SMOOTH_BALL.on && TP_CRISP.on && typeof g.getTransform === 'function') {
    const t = g.getTransform(), px = Math.round((t.a * c.width) / 40);
    if (!t.b && !t.c && t.a >= 4 && Math.abs(t.a - t.d) <= 1e-6 && px >= 2) {
      /* (the same whole-pixel corner as putSharp's, so a carried flag holds still against it) */
      const cx = Math.round(t.a * (x - 0.5) + t.e), cy = Math.round(t.d * (y - 0.5) + t.f);
      g.save();
      g.imageSmoothingEnabled = true;
      if (angle) {
        /* turned: straight from the art, scaled and turned in one bilinear resample (the smooth copy turned again was a
           second resample: 3.4 to 4.0 levels off the reference at 45 px a tile, ratio 1, against the bound of 2.6) */
        g.imageSmoothingQuality = 'low';
        g.setTransform(px / c.width, 0, 0, px / c.width, cx + px / 2, cy + px / 2);
        g.rotate(angle);
        g.drawImage(c, -c.width / 2, -c.width / 2);
      } else {
        g.imageSmoothingQuality = 'high';
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.drawImage(smoothCopy(c, px), cx, cy);
      }
      g.restore();
      return true;
    }
  }
  if (!angle) {
    /* (TP_CARRY: on whole device pixels, sharp, the corner a carried flag is put from) */
    if (TP_CARRY.on) putFlag(g, c, x, y);
    else put(g, c, x, y);
    return true;
  }
  /* (TP_CARRY: turned round the middle of the same whole-pixel cell, so a carried flag holds still against it) */
  if (TP_CARRY.on && TP_CRISP.on && typeof g.getTransform === 'function') {
    const t = g.getTransform(), px = Math.round((t.a * c.width) / 40);
    if (!t.b && !t.c && t.a >= 4 && Math.abs(t.a - t.d) <= 1e-6 && px >= 2) {
      const cx = Math.round(t.a * (x - 0.5) + t.e), cy = Math.round(t.d * (y - 0.5) + t.f);
      g.save();
      g.setTransform(1, 0, 0, 1, cx + px / 2, cy + px / 2);
      g.rotate(angle);
      g.drawImage(crispCopy(c, px), -px / 2, -px / 2);
      g.restore();
      return true;
    }
  }
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.drawImage(c, -0.5, -0.5, 1, 1);
  g.restore();
  return true;
}

/* one of the pack's splats for a team, 3 tiles across, or null */
export function tpSplat(P: TpSheets, team: number) {
  if (team !== TEAM_RED && team !== TEAM_BLUE) return null;
  const n = Math.max(1, Math.floor(P.img.splats.width / 120) - 1);
  return cut(P, 'splats', Math.floor(Math.random() * n) * 120, team === TEAM_RED ? 0 : 120, 120, team);
}
