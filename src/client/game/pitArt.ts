/* The ball pit's art (shared/pit.ts): the pit floor, its low rim, and the pit balls. render.ts calls in.

 The floor is a soft padded mat a shade darker than the arena, with a low rim drawn as a rounded lip where the pit
 meets open floor (the rim the pit balls bounce off; players roll over it). Pit balls are glossy little spheres in a
 cheerful palette, the same colors for everyone. Off screen ones aren't drawn. Without a game (the editor, the Learn
 page, a replay) they're drawn where the map starts them. */
import type { ParsedMap } from '../../shared/map';
import { PIT, PIT_COLORS, PIT_TILE, pitLayout, pitRim, pitRimAt } from '../../shared/pit';

/* ---------- the static tile ---------- */

/* One pit tile, over the floor drawStatic just painted. side: a gravity map (the pit seen from the side). */
export function drawPitTile(g: CanvasRenderingContext2D, m: ParsedMap, x: number, y: number, fine: boolean, light: boolean, side: boolean) {
  g.fillStyle = light ? 'rgba(70,90,150,0.22)' : 'rgba(10,16,40,0.42)';
  g.fillRect(x, y, 1, 1);
  if (fine) {
    /* the mat's quilting: a soft diamond stitch, every tile the same so the pit reads as one surface */
    g.strokeStyle = light ? 'rgba(255,255,255,0.35)' : 'rgba(150,170,255,0.09)';
    g.lineWidth = 0.025;
    g.beginPath();
    g.moveTo(x + 0.5, y);
    g.lineTo(x + 1, y + 0.5);
    g.lineTo(x + 0.5, y + 1);
    g.lineTo(x, y + 0.5);
    g.closePath();
    g.stroke();
  }
  /* the rim: a raised lip on each open side (side view: the sides and floor of the pit; its top is open) */
  const lip = (x0: number, y0: number, w: number, h: number) => {
    g.fillStyle = light ? 'rgba(255,255,255,0.85)' : 'rgba(205,215,255,0.5)';
    g.fillRect(x0, y0, w, h);
  };
  if (!pitRimAt(m.def, x, y)) return;
  const open = (dx: number, dy: number) => {
    const c = m.grid[y + dy]?.[x + dx];
    return c !== undefined && c !== PIT_TILE && c !== '#' && c !== '=' && c !== '~' && c !== '&' && c !== '$' && c !== '+';
  };
  const e = 0.07;
  if (!side && open(0, -1)) lip(x, y, 1, e);
  if (open(0, 1)) lip(x, y + 1 - e, 1, e);
  if (open(-1, 0)) lip(x, y, e, 1);
  if (open(1, 0)) lip(x + 1 - e, y, e, 1);
}

/* ---------- the pit balls ---------- */

/* each color's fill, a darker edge and a lighter top (made once) */
const SHADES = PIT_COLORS.map((c) => {
  const n = parseInt(c.slice(1), 16), r = (n >> 16) & 255, gg = (n >> 8) & 255, b = n & 255;
  const mix = (k: number, to: number) => `rgb(${Math.round(r + (to - r) * k)},${Math.round(gg + (to - gg) * k)},${Math.round(b + (to - b) * k)})`;
  return { fill: c, edge: mix(0.35, 0), shine: mix(0.55, 255) };
});

/* The pit balls at `pos` (x, y pairs, the game's: client.pitView), or where the map starts them. inView: skip what's
   off screen. */
let seen = new Int32Array(128);
export function drawPit(g: CanvasRenderingContext2D, m: ParsedMap, pos: Float32Array | undefined, inView: (x: number, y: number, pad?: number) => boolean, light: boolean) {
  const lay = pitLayout(m.def);
  if (!lay.length) return;
  const r = PIT.r, TAU = Math.PI * 2;
  /* a soft shadow under each (one path), then the balls by color (one path each), then their shine */
  /* (where each is: the game's positions, or where the map starts them) */
  const live = !!pos && pos.length === lay.length * 2;
  const X = (i: number) => (live ? pos![i * 2] : lay[i].x), Y = (i: number) => (live ? pos![i * 2 + 1] : lay[i].y);
  if (seen.length < lay.length) seen = new Int32Array(lay.length);
  let ns = 0;
  g.save();
  g.fillStyle = light ? 'rgba(20,30,60,0.18)' : 'rgba(0,0,0,0.32)';
  g.beginPath();
  for (let i = 0; i < lay.length; i++) {
    const x = X(i), y = Y(i);
    if (!inView(x, y, 1)) continue;
    seen[ns++] = i;
    g.moveTo(x + r + 0.04, y + 0.05);
    g.arc(x + 0.04, y + 0.05, r, 0, TAU);
  }
  g.fill();
  for (let c = 0; c < SHADES.length; c++) {
    g.fillStyle = SHADES[c].fill;
    g.strokeStyle = SHADES[c].edge;
    g.lineWidth = 0.03;
    g.beginPath();
    let any = false;
    for (let k = 0; k < ns; k++) {
      const i = seen[k];
      if (lay[i].c !== c) continue;
      const x = X(i), y = Y(i);
      g.moveTo(x + r, y);
      g.arc(x, y, r, 0, TAU);
      any = true;
    }
    if (!any) continue;
    g.fill();
    g.stroke();
    g.fillStyle = SHADES[c].shine;
    g.beginPath();
    for (let k = 0; k < ns; k++) {
      const i = seen[k];
      if (lay[i].c !== c) continue;
      const x = X(i), y = Y(i);
      g.moveTo(x - r * 0.3 + r * 0.32, y - r * 0.35);
      g.arc(x - r * 0.3, y - r * 0.35, r * 0.32, 0, TAU);
    }
    g.fill();
  }
  /* a white glint on each */
  g.fillStyle = 'rgba(255,255,255,0.8)';
  g.beginPath();
  for (let k = 0; k < ns; k++) {
    const i = seen[k];
    const x = X(i), y = Y(i);
    g.moveTo(x - r * 0.38 + r * 0.13, y - r * 0.42);
    g.arc(x - r * 0.38, y - r * 0.42, r * 0.13, 0, TAU);
  }
  g.fill();
  g.restore();
}

/* The rim as lines (the editor's overlay draws it over everything, so the map maker sees where balls are held) */
/* (worked out once per version of the map: the editor draws these every frame, and a whole-map scan each time made a
   big map's editor lag) */
const RIM = new WeakMap<object, number[][]>();
export function drawPitRimLines(g: CanvasRenderingContext2D, m: ParsedMap, px: number) {
  let segs = RIM.get(m.def);
  if (!segs) RIM.set(m.def, (segs = pitRim(m.def)));
  if (!segs.length) return;
  g.save();
  g.strokeStyle = 'rgba(255,255,255,0.55)';
  g.lineWidth = Math.max(0.04, 1.5 * px);
  g.beginPath();
  for (const [ax, ay, bx, by] of segs) {
    g.moveTo(ax, ay);
    g.lineTo(bx, by);
  }
  g.stroke();
  g.restore();
}

const STILL_FRAMES = 8;
/* the biggest picture kept (device pixels); past this a pit is drawn directly */
const CACHE_MAX_PX = 4_000_000;
export class PitCache {
  private can: HTMLCanvasElement | null = null;
  private last = new Float32Array(0);
  private still = 0;
  private valid = false;
  private S = 0;
  private light = false;
  private def: object | null = null;
  private ox = 0;
  private oy = 0;

  draw(g: CanvasRenderingContext2D, m: ParsedMap, pos: Float32Array | undefined, inView: (x: number, y: number, pad?: number) => boolean, light: boolean, on: boolean) {
    if (!on || !pos || !pos.length || typeof document === 'undefined') return drawPit(g, m, pos, inView, light);
    const last = this.last;
    let same = last.length === pos.length;
    for (let i = 0; same && i < pos.length; i++) same = last[i] === pos[i];
    if (!same) {
      if (last.length !== pos.length) this.last = new Float32Array(pos.length);
      this.last.set(pos);
      this.still = 0;
      this.valid = false;
      return drawPit(g, m, pos, inView, light);
    }
    if (++this.still < STILL_FRAMES) return drawPit(g, m, pos, inView, light);
    /* the world's transform must be a plain scale with a whole-pixel offset (it always is in a game: render.ts snaps it) */
    const tf = g.getTransform();
    const S = tf.a;
    if (tf.b || tf.c || tf.d !== S || tf.e !== Math.round(tf.e) || tf.f !== Math.round(tf.f)) return drawPit(g, m, pos, inView, light);
    if (!this.valid || S !== this.S || light !== this.light || m.def !== this.def) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < pos.length; i += 2) {
        const x = pos[i], y = pos[i + 1];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      /* (a ball, its shadow's offset and the edge's soft pixels) */
      const pad = PIT.r + 0.15;
      const ox = Math.floor((x0 - pad) * S), oy = Math.floor((y0 - pad) * S);
      const w = Math.ceil((x1 + pad) * S) - ox + 1, h = Math.ceil((y1 + pad) * S) - oy + 1;
      if (!(w > 0 && h > 0) || w * h > CACHE_MAX_PX) return drawPit(g, m, pos, inView, light);
      const c = (this.can ??= document.createElement('canvas'));
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      const cg = c.getContext('2d')!;
      cg.setTransform(1, 0, 0, 1, 0, 0);
      cg.clearRect(0, 0, w, h);
      cg.setTransform(S, 0, 0, S, -ox, -oy);
      drawPit(cg, m, pos, () => true, light);
      this.valid = true;
      this.S = S;
      this.light = light;
      this.def = m.def;
      this.ox = ox;
      this.oy = oy;
    }
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.can!, tf.e + this.ox, tf.f + this.oy);
    g.restore();
  }
}
