
const SOCCER_FRAMES = 24;
/* the games whose big ball is a soccer ball: Boostball (both arenas) */
export const soccerGame = (def: { mode?: string; mini?: string } | null | undefined) => !!def && def.mode === 'mini' && def.mini === 'boostball';

/* ---------- the panels ---------- */
const PHI = (1 + Math.sqrt(5)) / 2;
const norm = (v: number[]) => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};
/* the icosahedron's 12 corners (the pentagons' middles) and 20 faces (the hexagons' middles) */
const ICO: number[][] = [];
for (const a of [-1, 1]) for (const b of [-PHI, PHI]) ICO.push([0, a, b], [a, b, 0], [b, 0, a]);
const FACES: number[][] = [];
{
  const edge = 2;
  const near = (p: number[], q: number[]) => Math.abs(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) - edge) < 1e-6;
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++) {
    const [a, b, c] = [ICO[i], ICO[j], ICO[k]];
    if (near(a, b) && near(b, c) && near(a, c)) FACES.push([0, 1, 2].map((n) => a[n] + b[n] + c[n]));
  }
}
/* the truncated faces' distances from the middle: cut each edge a third of the way from each end */
const third = (a: number[], b: number[]) => [0, 1, 2].map((n) => a[n] + (b[n] - a[n]) / 3);
const P_DIR = ICO.map(norm), H_DIR = FACES.map(norm);
const D_P = (() => {
  const a = ICO[0], b = ICO.find((q) => q !== a && Math.abs(Math.hypot(q[0] - a[0], q[1] - a[1], q[2] - a[2]) - 2) < 1e-6)!;
  const p = third(a, b), n = P_DIR[0];
  return p[0] * n[0] + p[1] * n[1] + p[2] * n[2];
})();
const D_H = (() => {
  const n = H_DIR[0], dot = (q: number[]) => q[0] * n[0] + q[1] * n[1] + q[2] * n[2];
  /* a face's corners are the three icosahedron corners nearest its middle */
  const cs = [...ICO].sort((p, q) => dot(q) - dot(p)).slice(0, 3);
  const p = third(cs[0], cs[1]);
  return p[0] * n[0] + p[1] * n[1] + p[2] * n[2];
})();

/* the face directions over their distances, flat (soccerAt's inner loops) */
const PF = Float64Array.from(P_DIR.flatMap((n) => n.map((v) => v / D_P)));
const HF = Float64Array.from(H_DIR.flatMap((n) => n.map((v) => v / D_H)));
/* the faces' measure (dot over distance) changes about this much per radian across an edge: a blend a pixel wide is
   AA times the pixel's angle */
const AA = 0.3;
/* the colours (linear 0..255 sRGB bytes): white panels, black pentagons, grey seams */
const WHITE = [246, 246, 241], BLACK = [28, 30, 36], SEAM = [150, 155, 162];

/* The panel colour at the unit direction (x, y, z), `aa` the blend width (about a pixel, in the faces' own measure):
   writes r, g, b into out. */
function soccerAt(x: number, y: number, z: number, aa: number, out: number[]) {
  /* the face a ray from the middle meets first: the one with the most dot over distance */
  let p1 = -1e9, h1 = -1e9, h2 = -1e9;
  for (let i = 0; i < 36; i += 3) {
    const s = x * PF[i] + y * PF[i + 1] + z * PF[i + 2];
    if (s > p1) p1 = s;
  }
  for (let i = 0; i < 60; i += 3) {
    const s = x * HF[i] + y * HF[i + 1] + z * HF[i + 2];
    if (s > h1) {
      h2 = h1;
      h1 = s;
    } else if (s > h2) h2 = s;
  }
  /* black by how far inside a pentagon; a seam along any edge (pentagon or hexagon) */
  const inP = smooth((p1 - h1) / aa);
  const edgeH = Math.min(Math.abs(p1 - h1), h1 - h2);
  const seam = 1 - smooth((edgeH - aa * 0.9) / aa);
  for (let c = 0; c < 3; c++) {
    const base = WHITE[c] + (BLACK[c] - WHITE[c]) * inP;
    out[c] = base + (SEAM[c] - base) * seam * (1 - inP) * 0.85;
  }
}
/* 0 below -1, 1 above 1, a smooth step between */
const smooth = (t: number) => {
  const u = Math.max(0, Math.min(1, (t + 1) / 2));
  return u * u * (3 - 2 * u);
};

/* a fixed turn of the pattern, so a panel edge doesn't line up with the screen */
const TILT = (() => {
  const a = 0.45, b = 0.3;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  /* about z by a, then about y by b */
  return [ca * cb, -sa, ca * sb, sa * cb, ca, sa * sb, -sb, 0, cb];
})();

/* One 2D frame: the ball seen from above, `size` px square (the ball fills it), turned `k` steps of the roll about the
   picture's x axis (the panels at the middle moving down the picture as k grows). RGBA, see-through outside. */
function soccerPixels(size: number, k: number): Uint8ClampedArray<ArrayBuffer> {
  const px = new Uint8ClampedArray(size * size * 4);
  const th = (k / SOCCER_FRAMES) * Math.PI * 2, c = Math.cos(th), s = Math.sin(th);
  const r = size / 2, aa = (AA * 2) / size, out = [0, 0, 0];
  const T = TILT;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = (i + 0.5 - r) / r, y = (j + 0.5 - r) / r, d2 = x * x + y * y;
    const o = (j * size + i) * 4;
    if (d2 >= 1) continue;
    const z = Math.sqrt(1 - d2);
    /* back into the ball's own frame: undo the roll about x (y down the picture, z toward the viewer), then the tilt */
    const y1 = y * c + z * s, z1 = -y * s + z * c;
    const bx = T[0] * x + T[3] * y1 + T[6] * z1, by = T[1] * x + T[4] * y1 + T[7] * z1, bz = T[2] * x + T[5] * y1 + T[8] * z1;
    soccerAt(bx, by, bz, aa / Math.max(0.25, z), out);
    /* a soft edge a pixel wide */
    const edge = Math.min(1, (1 - Math.sqrt(d2)) * r * 1.2);
    px[o] = out[0];
    px[o + 1] = out[1];
    px[o + 2] = out[2];
    px[o + 3] = 255 * edge;
  }
  return px;
}

/* The 3D texture: the panels on an equirectangular map, w × h (three's SphereGeometry UVs), opaque RGBA. */
export function soccerEquirect(w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
  const px = new Uint8ClampedArray(w * h * 4), out = [0, 0, 0];
  for (let j = 0; j < h; j++) {
    const th = ((j + 0.5) / h) * Math.PI, st = Math.sin(th), ct = Math.cos(th);
    for (let i = 0; i < w; i++) {
      const ph = ((i + 0.5) / w) * Math.PI * 2;
      /* (a texel's width shrinks toward the poles: the blend in the faces' measure stays about a texel) */
      soccerAt(-Math.cos(ph) * st, ct, Math.sin(ph) * st, (AA * Math.PI) / h, out);
      const o = (j * w + i) * 4;
      px[o] = out[0];
      px[o + 1] = out[1];
      px[o + 2] = out[2];
      px[o + 3] = 255;
    }
  }
  return px;
}

/* ---------- the roll ---------- */
interface SoccerRoll { x: number; y: number; roll: number; ux: number; uy: number }
/* Moves the roll on to (x, y) for a ball of radius R: the roll grows by distance over radius, the way it travels
   eases toward the motion (a jump across the map, a goal's reset, doesn't spin it). Returns the frame to show. */
export function rollTo(st: SoccerRoll, x: number, y: number, R: number): number {
  const mx = x - st.x, my = y - st.y, d = Math.hypot(mx, my);
  if (d > 1e-5 && d < 3) {
    st.roll += d / R;
    const k = Math.min(1, d * 1.5);
    st.ux += (mx / d - st.ux) * k;
    st.uy += (my / d - st.uy) * k;
    const l = Math.hypot(st.ux, st.uy) || 1;
    st.ux /= l;
    st.uy /= l;
  }
  st.x = x;
  st.y = y;
  return soccerFrame(st.roll);
}
const soccerFrame = (roll: number) => ((Math.floor((roll / (Math.PI * 2)) * SOCCER_FRAMES) % SOCCER_FRAMES) + SOCCER_FRAMES) % SOCCER_FRAMES;

/* each canvas's roll (a game, a replay and a clip each keep their own) */
const rolls = new WeakMap<object, SoccerRoll>();
export function soccerRollOf(key: object, x: number, y: number): SoccerRoll {
  let st = rolls.get(key);
  if (!st) rolls.set(key, (st = { x, y, roll: 0, ux: 0, uy: 1 }));
  return st;
}

/* ---------- the canvas side (browser only) ---------- */
/* the baked sizes: px across, the smallest at least the ball's size on screen */
const SIZES = [32, 64, 128, 256];
/* per size, one sheet: the 24 frames and the shading in a 5 × 5 grid (one picture to draw from: switching between 24
   canvases as it rolls cost more than the drawing) */
const COLS = 5;
interface Sheet { c: HTMLCanvasElement; g: CanvasRenderingContext2D; baked: boolean[] }
const sheets = new Map<number, Sheet>();
const canvas = (w: number, h = w) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};
const sizeFor = (px: number) => {
  for (const s of SIZES) if (s >= px) return s;
  return SIZES[SIZES.length - 1];
};
function sheetFor(size: number): Sheet {
  let sh = sheets.get(size);
  if (sh) return sh;
  const c = canvas(size * COLS);
  sh = { c, g: c.getContext('2d')!, baked: [] };
  paintShade(sh.g, size, (SOCCER_FRAMES % COLS) * size, Math.floor(SOCCER_FRAMES / COLS) * size);
  sheets.set(size, sh);
  return sh;
}
const bake = (sh: Sheet, size: number, k: number) => {
  sh.g.putImageData(new ImageData(soccerPixels(size, k), size, size), (k % COLS) * size, Math.floor(k / COLS) * size);
  sh.baked[k] = true;
};
/* the rest of a sheet's frames, one per idle moment (a frame is a few ms: never in the middle of a game's frame) */
const idle = (fn: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 500 }) : setTimeout(fn, 16));
function bakeRest(sh: Sheet, size: number) {
  const k = sh.baked.findIndex((b) => !b);
  const next = k < 0 ? sh.baked.length < SOCCER_FRAMES ? sh.baked.length : -1 : k;
  if (next < 0) return;
  idle(() => {
    if (!sh.baked[next]) bake(sh, size, next);
    bakeRest(sh, size);
  });
}
/* The sheet at `size` and the frame to draw for k: k once it's baked; until then the nearest baked one (the first
   frame is baked at once, the rest in idle moments) */
function soccerSheet(size: number, k: number): { c: HTMLCanvasElement; k: number } {
  const sh = sheetFor(size);
  if (sh.baked[k]) return { c: sh.c, k };
  if (!sh.baked.some(Boolean)) {
    bake(sh, size, k);
    bakeRest(sh, size);
    return { c: sh.c, k };
  }
  for (let d = 1; d < SOCCER_FRAMES; d++) {
    const a = (k + d) % SOCCER_FRAMES, b = (k - d + SOCCER_FRAMES) % SOCCER_FRAMES;
    if (sh.baked[b]) return { c: sh.c, k: b };
    if (sh.baked[a]) return { c: sh.c, k: a };
  }
  return { c: sh.c, k };
}
/* the light on it (from the top left, as the balls), darker toward the edge, and a thin dark rim, in the cell at (ox, oy) */
function paintShade(g: CanvasRenderingContext2D, size: number, ox: number, oy: number) {
  const r = size / 2, cx = ox + r, cy = oy + r;
  const dark = g.createRadialGradient(cx, cy, r * 0.55, cx, cy, r);
  dark.addColorStop(0, 'rgba(20,24,34,0)');
  dark.addColorStop(1, 'rgba(20,24,34,0.42)');
  g.fillStyle = dark;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  const hi = g.createRadialGradient(ox + r * 0.62, oy + r * 0.55, 0, ox + r * 0.62, oy + r * 0.55, r * 0.75);
  hi.addColorStop(0, 'rgba(255,255,255,0.55)');
  hi.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = hi;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(30,32,40,0.85)';
  g.lineWidth = Math.max(1, size / 64);
  g.beginPath();
  g.arc(cx, cy, r - g.lineWidth / 2, 0, Math.PI * 2);
  g.stroke();
}
/* The ball at (x, y), radius R, in tile units on `g` (its transform maps tiles to px; `pxPerTile` that scale), frame
   `k` turned toward (ux, uy). `baseR`: its radius on the floor, which picks the baked size (so a ball rising, drawn
   a little bigger, doesn't switch sizes and bake another set). */
export function drawSoccer(g: CanvasRenderingContext2D, x: number, y: number, R: number, pxPerTile: number, k0: number, ux: number, uy: number, baseR = R) {
  const size = sizeFor(2 * baseR * pxPerTile), { c: sheet, k } = soccerSheet(size, k0);
  /* (the frames roll toward +y: turn that onto the travel; the turn undone by hand, cheaper than save and restore) */
  const a = Math.atan2(uy, ux) - Math.PI / 2;
  g.translate(x, y);
  g.rotate(a);
  g.drawImage(sheet, (k % COLS) * size, Math.floor(k / COLS) * size, size, size, -R, -R, 2 * R, 2 * R);
  g.rotate(-a);
  g.translate(-x, -y);
  g.drawImage(sheet, (SOCCER_FRAMES % COLS) * size, Math.floor(SOCCER_FRAMES / COLS) * size, size, size, x - R, y - R, 2 * R, 2 * R);
}
/* its shadow on the floor: an ellipse rw × rh (tiles) round (x, y) at `alpha`, as the other pucks' (one plain fill:
   a baked soft shadow scaled up cost ten times as much) */
export function drawSoccerShadow(g: CanvasRenderingContext2D, x: number, y: number, rw: number, rh: number, alpha: number) {
  g.fillStyle = `rgba(0,0,0,${alpha.toFixed(3)})`;
  g.beginPath();
  g.ellipse(x, y, rw, rh, 0, 0, Math.PI * 2);
  g.fill();
}
/* the ball standing still (a map's picture: MapPreview), with its shadow */
export function drawSoccerStill(g: CanvasRenderingContext2D, x: number, y: number, R: number, pxPerTile: number) {
  drawSoccerShadow(g, x + 0.08, y + 0.22, R * 0.97, R * 0.82, 0.34);
  drawSoccer(g, x, y, R, pxPerTile, 0, 0, 1);
}
