import type { ParsedMap } from '../../../shared/map';
import { KIT_TINTS } from '../../../shared/decorKit';
import { drawLiveProp, drawStaticProps } from './art';
import { decorFor, decorSettingOf, propBox, type Decor, type DecorProp } from './gen';
import { drawAmb, drawRay, drawWorn } from './cozyArt';
import { drawKind, withItem } from './kit';
import { decorPal, mixHex, tintPal, type DecorPal, type DecorTheme } from './pal';

export { decorFor, propBox } from './gen';
export { drawKind, withItem } from './kit';
export { decorPal, tintPal } from './pal';

/* What render.ts asks for (decor/level.ts): auto, Auto's layer at all (off unless the map's maker turned it on: then
   only the props placed by hand); full, the cozy layer over it; season the site's calendar look (render.ts sets them
   before it makes the map's picture and keys the picture on them) */
export const DECOR_OPTS = { auto: false, full: false, season: '' };
const cache = new WeakMap<ParsedMap, Map<string, Decor | null>>();
function decorOf(m: ParsedMap): Decor | null {
  const k = `${+DECOR_OPTS.auto}:${+DECOR_OPTS.full}:${DECOR_OPTS.season}`;
  let byKey = cache.get(m);
  if (!byKey) cache.set(m, (byKey = new Map()));
  let d = byKey.get(k);
  if (d === undefined) {
    const set = decorSettingOf(m.def);
    byKey.set(k, (d = decorFor(m, DECOR_OPTS.auto ? set : { ...set, k: 'off' }, { full: DECOR_OPTS.auto && DECOR_OPTS.full, season: DECOR_OPTS.season })));
  }
  return d;
}
let palKey = '', pal: DecorPal | null = null, tints: DecorPal[] = [];
const palOf = (t: DecorTheme) => {
  const k = `${t.floorA}${t.floorB}${t.wall}${t.wallShade}${t.void}${t.light}${t.fxInk ?? ''}${+DECOR_OPTS.full}`;
  if (k !== palKey || !pal) { palKey = k; pal = decorPal(t, DECOR_OPTS.full); tints = KIT_TINTS.map((c) => tintPal(t, pal!, c.hex)); }
  return pal;
};
/* a placed prop's colors: the pack's, or tinted */
const palFor = (P: DecorPal, p: DecorProp) => (p.it && p.it.item[6] ? tints[p.it.item[6] - 1] ?? P : P);
/* moving here: drawn each frame, not into the picture (level: 2 High, 1 Medium, 0 still) */
const moves = (p: DecorProp, level: number) => !!p.live && level >= p.live && (p.k === 'vine' || p.k === 'bird' || p.k === 'lantern');

/* into the map's picture: g is in tiles (drawStatic's transform), r the tiles it covers; layer 0 behind the walls (Auto's
   props and the placed ones), 1 in front of them (placed ones set so), both under every piece and ball */
export function drawDecorStatic(g: CanvasRenderingContext2D, m: ParsedMap, r: { x0: number; y0: number; x1: number; y1: number }, level: number, t: DecorTheme, layer: 0 | 1 = 0) {
  const d = decorOf(m);
  if (!d) return 0;
  const P = palOf(t);
  const inR = (p: DecorProp) => { if (!!p.it?.front !== (layer === 1)) return false; const b = propBox(p); return b[2] > r.x0 - 1 && b[0] < r.x1 + 1 && b[3] > r.y0 - 1 && b[1] < r.y1 + 1; };
  g.save();
  g.beginPath();
  g.rect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  g.clip();
  if (layer === 0) {
    /* (Full) the soft edge, worn paths and light shafts first, under every prop */
    if (d.vignette) drawGrounds(g, m, r, P, t, d.ground ?? 'garden');
    if (d.worn) for (const w of d.worn) drawWorn(g, P, w);
    if (d.rays) for (const ray of d.rays) drawRay(g, P, ray);
    drawStaticProps(g, P, d.theme, d.props.filter((p) => !p.it), inR, r.x0, r.x1, (p) => moves(p, level));
  }
  for (const p of d.props) {
    if (!p.it || !inR(p)) continue;
    const it = p.it.item;
    if (p.op !== undefined) g.globalAlpha = p.op;
    /* a soft shadow under a standing prop */
    if (p.sh) { g.fillStyle = P.light ? P.far2 : P.ink; const a = g.globalAlpha; g.globalAlpha = a * 0.35; g.beginPath(); g.ellipse(it[1] / 8, it[2] / 8 - 0.03, p.sh, 0.09, 0, 0, Math.PI * 2); g.fill(); g.globalAlpha = a; }
    withItem(g, it, () => drawKind(g, palFor(P, p), it[0], it[7] ?? '', d.theme, moves(p, level)));
    g.globalAlpha = 1;
  }
  g.restore();
  return d.props.length;
}

/* each frame, the live props in view: ctx in tiles (the renderer's map transform) */
export function drawDecorLive(ctx: CanvasRenderingContext2D, m: ParsedMap, view: { x0: number; y0: number; x1: number; y1: number }, t: number, level: number, th: DecorTheme) {
  const d = decorOf(m);
  if (!d || !level || !d.live.length) return 0;
  const P = palOf(th);
  let n = 0;
  for (const p of d.live) {
    if (p.live! > level) continue;
    const b = propBox(p);
    if (b[2] < view.x0 - 2 || b[0] > view.x1 + 2 || b[3] < view.y0 - 4 || b[1] > view.y1 + 1) continue;
    if (p.it) { const it = p.it.item; withItem(ctx, it, () => drawLiveProp(ctx, palFor(P, p), d.theme, { ...p, x: 0, y: 0, h: p.k === 'vine' ? 2.5 : p.h }, t)); }
    else drawLiveProp(ctx, P, d.theme, p, t);
    n++;
  }
  /* (Full, High) the drifting specks, fireflies and swaying grass in view */
  if (level >= 2 && d.amb) for (const a of d.amb) {
    if (a.x < view.x0 - 2 || a.x > view.x1 + 2 || a.y < view.y0 - 2 || a.y > view.y1 + 2) continue;
    drawAmb(ctx, P, a, t);
    n++;
  }
  ctx.globalAlpha = 1;
  return n;
}

/* the grounds round the play (top-down, Full): the empty cells get a ground of the set's kind (grass, cobbles, water,
   snow) made from the pack's own void color, fading out over the last tiles to the map's edge, so the props out there
   stand on something; then a soft edge darkens them a little toward the sides. The play's floor is never touched. */
const GROUND_TINT: Record<string, string> = { garden: '#5f8a4a', camp: '#55784a', farm: '#7d8a48', market: '#8a8070', city: '#7d7f86', harbor: '#3f7088', snow: '#e8eef4' };
function drawGrounds(g: CanvasRenderingContext2D, m: ParsedMap, r: { x0: number; y0: number; x1: number; y1: number }, P: DecorPal, t: DecorTheme, set: string) {
  const W = m.w, H = m.h, tint = GROUND_TINT[set] ?? GROUND_TINT.garden;
  const base = mixHex(t.void, tint, P.light ? 0.14 : 0.2), spot = mixHex(base, P.light ? '#000000' : '#ffffff', 0.05);
  for (let y = Math.max(0, Math.floor(r.y0)); y < Math.min(H, Math.ceil(r.y1)); y++) for (let x = Math.max(0, Math.floor(r.x0)); x < Math.min(W, Math.ceil(r.x1)); x++) {
    if (m.grid[y][x] !== ' ') continue;
    g.globalAlpha = Math.min(1, Math.min(x + 1, y + 1, W - x, H - y) / 3);
    g.fillStyle = base;
    g.fillRect(x, y, 1, 1);
    const h = Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
    if (h < 0.4) { g.fillStyle = spot; g.beginPath(); g.ellipse(x + 0.2 + h, y + 0.3 + h * 0.8, 0.28, 0.16, h * 3, 0, Math.PI * 2); g.fill(); }
  }
  g.globalAlpha = 1;
  g.save();
  g.beginPath();
  let any = false;
  for (let y = Math.max(0, Math.floor(r.y0)); y < Math.min(H, Math.ceil(r.y1)); y++) for (let x = Math.max(0, Math.floor(r.x0)); x < Math.min(W, Math.ceil(r.x1)); x++) {
    const c = m.grid[y][x];
    if (c === ' ') { g.rect(x, y, 1, 1); any = true; }
  }
  if (any) {
    g.clip();
    const gr = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6);
    gr.addColorStop(0, 'rgba(0,0,0,0)');
    gr.addColorStop(1, P.light ? 'rgba(60,40,20,0.10)' : 'rgba(0,0,0,0.22)');
    g.fillStyle = gr;
    g.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  }
  g.restore();
}
