
/* CIE L* (0 to 100) of an sRGB color */
function lstar(r: number, g: number, b: number) {
  const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const y = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (y * 24389) / 27;
}
/* art at L* 40 or darker needs no edge, L* 65 or paler a full one; nor does art under 25% alpha (soft glows, which only
   tint a light floor), and from 63% a full one; the edge's strongest alpha */
const EDGE_FROM = 40, EDGE_SPAN = 25, EDGE_A0 = 64, EDGE_ASPAN = 96, EDGE_ALPHA = 0.9;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/* the edge under the art in place: RGBA, w x h, straight (not premultiplied) alpha, as getImageData gives */
function backFlair(d: Uint8ClampedArray, w: number, h: number, ink: readonly [number, number, number]) {
  const n = w * h, pale = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = d[i * 4 + 3];
    if (a > EDGE_A0) pale[i] = clamp01((a - EDGE_A0) / EDGE_ASPAN) * clamp01((lstar(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) - EDGE_FROM) / EDGE_SPAN);
  }
  const out = new Float32Array(n);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if ((dx || dy) && xx >= 0 && xx < w && pale[yy * w + xx] > m) m = pale[yy * w + xx];
        }
      }
      out[y * w + x] = m * EDGE_ALPHA;
    }
  for (let i = 0; i < n; i++) {
    const ob = out[i];
    if (!ob) continue;
    const j = i * 4, a = d[j + 3] / 255, under = ob * (1 - a), A = a + under;
    if (A <= 0) continue;
    for (let k = 0; k < 3; k++) d[j + k] = (d[j + k] * a + ink[k] * under) / A;
    d[j + 3] = A * 255;
  }
}

const inkRgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/* a flair painted into a px x px canvas; with `ink` (a #rrggbb), its edge too */
export function paintFlair(g: CanvasRenderingContext2D, img: CanvasImageSource, px: number, ink?: string) {
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, px, px);
  if (!ink) return;
  try {
    const im = g.getImageData(0, 0, px, px);
    backFlair(im.data, px, px, inkRgb(ink));
    g.putImageData(im, 0, 0);
  } catch {
    /* (a picture the canvas can't read back is drawn plain) */
  }
}

