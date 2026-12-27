const PUFF = {
  /* ms each lives: the exit's, the entry's */
  exitLife: 540,
  entryLife: 315,
  /* the share of its life it sits heavy (dense, tight round the ball, swelling only a little) before it opens out */
  hold: 0.1,
  /* tiles across at the widest */
  exitSize: 6.7,
  entrySize: 3.2,
  /* the middle blob's opacity while it sits heavy; it thins as it opens out (the walls, tiles and the ball read through
     it from the first moment it opens) */
  alpha: 0.55,
  /* how fast it thins once it opens out: opacity (1 - v)^thin, v its share of the time since */
  thin: 3.2,
  /* the most clouds alive at once (the oldest first out) */
  most: 24,
  /* the dusty grey the portal's color is mixed into, and how much of it */
  dust: '#b9b2aa',
  dustK: 0.6,
};

interface Cloud { x: number; y: number; born: number; big: boolean; tone: string; seed: number; l?: number }

const easeOut = (u: number) => 1 - (1 - u) ** 3;
/* the share of its full size a cloud starts at (already well past the ball, so the heavy moment shows round it), and
   has reached when it opens out */
const GROW0 = 0.4;
const GROW1 = 0.48;
/* the middle thins faster still than PUFF.thin (MID_THIN more), so the centre clears first */
const MID_THIN = 1.5;
const LOBES = 5;

/* its size (a share of the full one) and opacity at `u` of its life: heavy first (dense, swelling a little), then it
   opens out fast (ease-out cubic) and slows to its full size while it thins */
function shape(u: number): [number, number, number] {
  const h = PUFF.hold;
  if (u < h) return [GROW0 + (GROW1 - GROW0) * (u / h), 1, 0];
  const v = (u - h) / (1 - h);
  return [GROW1 + (1 - GROW1) * easeOut(v), Math.pow(1 - v, PUFF.thin), v];
}

/* the cloud's blobs at `age` ms: [dx, dy, radius, alpha, sprite] each, tiles; empty once it is gone. `low`: one blob */
function cloudBlobs(c: Pick<Cloud, 'big' | 'seed'>, age: number, low: boolean): [number, number, number, number, number][] {
  const life = c.big ? PUFF.exitLife : PUFF.entryLife;
  if (age < 0 || age >= life) return [];
  const size = c.big ? PUFF.exitSize : PUFF.entrySize;
  const [grow, k, v] = shape(age / life);
  const a = PUFF.alpha * k * (c.big ? 1 : 0.8);
  const s0 = Math.floor(c.seed * 7) % 3;
  if (low) return [[0, 0, (size / 2) * grow, a, s0]];
  const out: [number, number, number, number, number][] = [[0, 0, size * 0.36 * grow, a * Math.pow(1 - v, MID_THIN), s0]];
  for (let i = 0; i < LOBES; i++) {
    /* round the middle at uneven angles, each drifting out at its own pace (the cloud billows rather than scales) */
    const ang = c.seed + i * ((Math.PI * 2) / LOBES) + (i % 2 ? 0.3 : -0.2);
    const r = size * (0.16 + 0.03 * (i % 2)) * grow, d = size * (0.06 + (0.2 + 0.04 * ((i + 1) % 3) / 2) * v) * grow;
    out.push([Math.cos(ang) * d, Math.sin(ang) * d, r, a * (0.7 + 0.06 * (i % 3)), (s0 + i + 1) % 3]);
  }
  return out;
}

/* how far the cloud reaches from its middle at `age`, tiles (the edge fade's strips) */
export function cloudReach(c: Pick<Cloud, 'big'>, age: number): number {
  const life = c.big ? PUFF.exitLife : PUFF.entryLife;
  return ((c.big ? PUFF.exitSize : PUFF.entrySize) / 2) * shape(Math.max(0, Math.min(1, age / life)))[0];
}

const hex = (s: string): [number, number, number] | null => {
  const h = s.replace('#', '');
  const f = h.length === 3 ? h.split('').map((x) => x + x).join('') : h.slice(0, 6);
  const n = parseInt(f, 16);
  return Number.isFinite(n) && /^[0-9a-f]{6}$/i.test(f) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : null;
};
/* '#rgb' / '#rrggbb' mixed toward the dust */
export function dustTone(color: string): string {
  const a = hex(color) ?? [185, 178, 170], b = hex(PUFF.dust)!, k = PUFF.dustK;
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(',')})`;
}

/* a lumpy sprite of a tone (variant 0 to 2: its lumps at other angles): a few round lumps, each lit on its top left and
   darker underneath, thinning to nothing at the edge */
const sprites = new Map<string, (HTMLCanvasElement | OffscreenCanvas)[]>();
function puffSprite(tone: string, variant = 0): HTMLCanvasElement | OffscreenCanvas | null {
  let s = sprites.get(tone);
  if (!s) {
    const m = /rgb\((\d+),(\d+),(\d+)\)/.exec(tone);
    const c = m ? [+m[1], +m[2], +m[3]] : [185, 178, 170];
    const mix = (to: number, k: number) => c.map((v) => Math.round(v + (to - v) * k)).join(',');
    const lit = mix(255, 0.35), mid = c.join(','), dark = mix(0, 0.32);
    const N = 112;
    s = [];
    for (let vi = 0; vi < 3; vi++) {
      const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(N, N) : typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: N, height: N }) : null;
      const g = cv?.getContext('2d') as CanvasRenderingContext2D | null | undefined;
      if (!cv || !g) return null;
      /* the lumps: round the middle, then the middle on top (each inside the sprite: distance + radius under N/2) */
      const lumps: [number, number, number][] = [];
      for (let i = 0; i < 6; i++) {
        const ang = vi * 0.9 + i * (Math.PI / 3) + (i % 2 ? 0.25 : -0.15), d = N * (0.2 + 0.03 * ((i + vi) % 3)), r = N * 0.5 - d - 1;
        lumps.push([N / 2 + Math.cos(ang) * d, N / 2 + Math.sin(ang) * d, r * 0.98]);
      }
      lumps.push([N / 2, N / 2, N * 0.34]);
      for (const [x, y, r] of lumps) {
        const gr = g.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.05, x, y, r);
        gr.addColorStop(0, `rgba(${lit},0.8)`);
        gr.addColorStop(0.45, `rgba(${mid},0.62)`);
        gr.addColorStop(0.8, `rgba(${dark},0.3)`);
        gr.addColorStop(1, `rgba(${dark},0)`);
        g.fillStyle = gr;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
      }
      s.push(cv);
    }
    if (sprites.size > 12) sprites.delete(sprites.keys().next().value!);
    sprites.set(tone, s);
  }
  return s[variant % s.length] ?? null;
}

/* the live clouds of a renderer: added by Renderer.portalPuff, drawn and aged by draw() */
export class Clouds {
  list: Cloud[] = [];
  add(c: Cloud) {
    this.list.push(c);
    if (this.list.length > PUFF.most) this.list.splice(0, this.list.length - PUFF.most);
  }
  /* each live cloud on `g` (map units), dropping those gone; `skip(c)`: not on this view (another floor) */
  draw(g: CanvasRenderingContext2D, now: number, low: boolean, skip?: (c: Cloud) => boolean) {
    const L = this.list;
    let j = 0;
    for (let i = 0; i < L.length; i++) if (now - L[i].born < (L[i].big ? PUFF.exitLife : PUFF.entryLife)) L[j++] = L[i];
    L.length = j;
    if (!j) return;
    const a0 = g.globalAlpha;
    for (const c of L) {
      if (skip?.(c)) continue;
      for (const [dx, dy, r, a, v] of cloudBlobs(c, now - c.born, low)) {
        if (a <= 0.003 || r <= 0.01) continue;
        const img = puffSprite(c.tone, v);
        if (!img) continue;
        g.globalAlpha = a0 * a;
        g.drawImage(img as CanvasImageSource, c.x + dx - r, c.y + dy - r, r * 2, r * 2);
      }
    }
    g.globalAlpha = a0;
  }
}
