
interface Pixels { w: number; h: number; data: Uint8Array }

import { MAP_AREA_LIMIT, MAP_SIDE_LIMIT } from './mapLimits';

/* the largest map image read, a pixel a tile (most classic maps are under 100 tiles a side; the biggest imported,
   SirenaMap, is 1247 by 496; the longest that plays, 3 by 1,500): the map limits' side, and their area checked before
   anything is inflated, so an image holds at most 640,000 pixels (about 15 MB to read at 16 bits a channel; the side
   alone allowed 2,250,000 before big-maps) */
const PNG_MAX_SIDE = MAP_SIDE_LIMIT;

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];

async function inflate(parts: Uint8Array[], max: number): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate');
  const w = ds.writable.getWriter();
  /* (written and read at once, so a large image never sits whole in both buffers; errors surface on the read) */
  const writing = (async () => {
    for (const p of parts) await w.write(p as Uint8Array<ArrayBuffer>);
    await w.close();
  })().catch(() => {});
  const out = new Uint8Array(max);
  let n = 0;
  const r = ds.readable.getReader();
  try {
    for (;;) {
      const { value, done } = await r.read();
      if (done) break;
      if (n + value.length > max) throw new Error('The map image has more data than its size says.');
      out.set(value, n);
      n += value.length;
    }
  } finally {
    void r.cancel().catch(() => {});
    await writing;
  }
  if (n < max) throw new Error('The map image is cut short.');
  return out;
}

export async function decodePng(buf: Uint8Array): Promise<Pixels> {
  if (buf.length < 33 || SIG.some((b, i) => buf[i] !== b)) throw new Error('That is not a PNG image.');
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = 8, w = 0, h = 0, depth = 0, type = 0, interlace = 0;
  let plte: Uint8Array | null = null, trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (p + 8 <= buf.length) {
    const len = dv.getUint32(p);
    const kind = String.fromCharCode(buf[p + 4], buf[p + 5], buf[p + 6], buf[p + 7]);
    if (p + 12 + len > buf.length) throw new Error('The map image is cut short.');
    const data = buf.subarray(p + 8, p + 8 + len);
    if (kind === 'IHDR') { w = dv.getUint32(p + 8); h = dv.getUint32(p + 12); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (kind === 'PLTE') plte = data;
    else if (kind === 'tRNS') trns = data;
    else if (kind === 'IDAT') idat.push(data);
    else if (kind === 'IEND') break;
    p += 12 + len;
  }
  if (!w || !h) throw new Error('The map image has no size.');
  if (w > PNG_MAX_SIDE || h > PNG_MAX_SIDE) throw new Error(`The map is too big (${w} by ${h}; ${PNG_MAX_SIDE.toLocaleString('en-US')} a side at most).`);
  if (w * h > MAP_AREA_LIMIT) throw new Error(`The map is too big (${w} by ${h}; ${MAP_AREA_LIMIT.toLocaleString('en-US')} tiles at most).`);
  if (interlace) throw new Error('Interlaced PNG images aren’t supported. Save it again without interlacing.');
  const ch = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
  if (!ch || ![1, 2, 4, 8, 16].includes(depth)) throw new Error('That PNG’s color format isn’t supported.');
  if (type === 3 && !plte) throw new Error('The map image has no palette.');
  const bpp = Math.max(1, (ch * depth) / 8);
  const stride = Math.ceil((w * ch * depth) / 8);
  const raw = await inflate(idat, (stride + 1) * h);
  const px = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? px[y * stride + i - bpp] : 0;
      const b = y ? px[(y - 1) * stride + i] : 0;
      const c = y && i >= bpp ? px[(y - 1) * stride + i - bpp] : 0;
      let v = raw[src + i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * stride + i] = v & 255;
    }
  }
  const out = new Uint8Array(w * h * 4);
  const sample = (y: number, i: number) => {
    if (depth === 8) return px[y * stride + i];
    if (depth === 16) return px[y * stride + i * 2];
    const bit = i * depth, byte = px[y * stride + (bit >> 3)];
    return (byte >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
  };
  const scale = depth < 8 && type !== 3 ? 255 / ((1 << depth) - 1) : 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    if (type === 3) {
      const k = sample(y, x);
      out[o] = plte![k * 3] ?? 0; out[o + 1] = plte![k * 3 + 1] ?? 0; out[o + 2] = plte![k * 3 + 2] ?? 0;
      out[o + 3] = trns && k < trns.length ? trns[k] : 255;
    } else {
      const s = (j: number) => Math.round(sample(y, x * ch + j) * scale);
      if (type === 0 || type === 4) { out[o] = out[o + 1] = out[o + 2] = s(0); out[o + 3] = type === 4 ? s(1) : 255; }
      else { out[o] = s(0); out[o + 1] = s(1); out[o + 2] = s(2); out[o + 3] = type === 6 ? s(3) : 255; }
    }
  }
  return { w, h, data: out };
}
