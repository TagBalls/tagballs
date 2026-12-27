/* A small PNG reader and writer. It needs no library and works in a browser and in Node. It does not go through a canvas,
   because a canvas may change a color by a shade, and in this format every color has a meaning. */
export const SIDE_MAX = 200;

const through = async (data, stream) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());
const join = (parts) => {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((n, p) => (all.set(p, n), n + p.length), 0);
  return all;
};
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n; });
const crc32 = (b) => { let c = 0xffffffff; for (const v of b) c = CRC[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

function chunk(type, data) {
  const c = new Uint8Array(12 + data.length), v = new DataView(c.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) c[4 + i] = type.charCodeAt(i);
  c.set(data, 8);
  v.setUint32(8 + data.length, crc32(c.subarray(4, 8 + data.length)));
  return c;
}

/* picture: { width, height, rgba }. Writes no text, no date and no color profile into the file. */
export async function writePng({ width: w, height: h, rgba }) {
  let clear = false;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) clear = true;
  const ch = clear ? 4 : 3, raw = new Uint8Array(h * (w * ch + 1));
  for (let y = 0, o = 0; y < h; y++) {
    raw[o++] = 0;
    for (let x = 0; x < w; x++) for (let k = 0; k < ch; k++) raw[o++] = rgba[(y * w + x) * 4 + k];
  }
  const head = new Uint8Array(13), v = new DataView(head.buffer);
  v.setUint32(0, w); v.setUint32(4, h); head[8] = 8; head[9] = clear ? 6 : 2;
  return join([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    chunk('IDAT', await through(raw, new CompressionStream('deflate'))), chunk('IEND', new Uint8Array(0))]);
}

/* Reads PNG files of every color type and depth that are not interlaced. */
export async function readPng(b) {
  if (b[0] !== 137 || b[1] !== 80 || b[2] !== 78 || b[3] !== 71) throw new Error('This is not a PNG picture.');
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), parts = [];
  let p = 8, w = 0, h = 0, depth = 0, type = 0, lace = 0, palette = null, trns = null;
  while (p + 8 <= b.length) {
    const n = v.getUint32(p), kind = String.fromCharCode(...b.subarray(p + 4, p + 8)), d = b.subarray(p + 8, p + 8 + n);
    if (kind === 'IHDR') { w = v.getUint32(p + 8); h = v.getUint32(p + 12); depth = d[8]; type = d[9]; lace = d[12]; }
    else if (kind === 'PLTE') palette = d;
    else if (kind === 'tRNS') trns = d;
    else if (kind === 'IDAT') parts.push(d);
    else if (kind === 'IEND') break;
    p += 12 + n;
  }
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!w || !h || !parts.length || !ch || (type === 3 && !palette)) throw new Error('This PNG is broken.');
  if (w > SIDE_MAX || h > SIDE_MAX) throw new Error(`This picture is ${w} by ${h}. A map has one pixel a tile and is at most ${SIDE_MAX} by ${SIDE_MAX}, so this looks like a picture of a map, not the map file.`);
  if (lace) throw new Error('This PNG is interlaced. Save it again without interlacing.');
  const raw = await through(join(parts), new DecompressionStream('deflate'));
  const bpp = Math.max(1, (ch * depth) / 8), stride = Math.ceil((w * ch * depth) / 8), px = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? px[y * stride + i - bpp] : 0, u = y ? px[(y - 1) * stride + i] : 0, c = y && i >= bpp ? px[(y - 1) * stride + i - bpp] : 0;
      let s = raw[y * (stride + 1) + 1 + i];
      if (filter === 1) s += a;
      else if (filter === 2) s += u;
      else if (filter === 3) s += (a + u) >> 1;
      else if (filter === 4) {
        const q = a + u - c, pa = Math.abs(q - a), pb = Math.abs(q - u), pc = Math.abs(q - c);
        s += pa <= pb && pa <= pc ? a : pb <= pc ? u : c;
      }
      px[y * stride + i] = s;
    }
  }
  const sample = (y, i) => {
    if (depth === 8) return px[y * stride + i];
    if (depth === 16) return px[y * stride + i * 2];
    const bit = i * depth;
    return (px[y * stride + (bit >> 3)] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
  };
  const scale = depth < 8 && type !== 3 ? 255 / ((1 << depth) - 1) : 1, rgba = new Uint8Array(w * h * 4);
  /* one color of a picture without alpha can stand for "clear" */
  const key = trns && type !== 3 ? new DataView(trns.buffer, trns.byteOffset, trns.byteLength) : null;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, s = (k) => Math.round(sample(y, x * ch + k) * scale);
    if (type === 3) { const k = sample(y, x); rgba.set([palette[k * 3], palette[k * 3 + 1], palette[k * 3 + 2], trns && k < trns.length ? trns[k] : 255], o); }
    else if (type === 0 || type === 4) rgba.set([s(0), s(0), s(0), type === 4 ? s(1) : 255], o);
    else rgba.set([s(0), s(1), s(2), type === 6 ? s(3) : 255], o);
    if (key && depth <= 8 && (type === 0 ? sample(y, x) === key.getUint16(0)
      : type === 2 && [0, 1, 2].every((k) => s(k) === key.getUint16(k * 2)))) rgba[o + 3] = 0;
  }
  return { width: w, height: h, rgba };
}
