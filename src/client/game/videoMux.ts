
export interface MuxChunk {
  data: Uint8Array;
  /* microseconds */
  ts: number;
  dur: number;
  key: boolean;
}

/* ---------- bytes ---------- */
const enc = new TextEncoder();
const cat = (parts: Uint8Array[]) => {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const u16 = (v: number) => Uint8Array.of((v >>> 8) & 255, v & 255);
const u32 = (v: number) => Uint8Array.of((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
const zeros = (n: number) => new Uint8Array(n);

/* ---------- MP4 ---------- */
const box = (type: string, ...body: Uint8Array[]) => {
  const inner = cat(body);
  return cat([u32(8 + inner.length), enc.encode(type), inner]);
};
const full = (type: string, version: number, flags: number, ...body: Uint8Array[]) => box(type, Uint8Array.of(version, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255), ...body);
const MATRIX = cat([0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].map(u32));

/* An MP4 (H.264): `avcC` is the encoder's decoderConfig.description. */
export function muxMp4(chunks: readonly MuxChunk[], avcC: Uint8Array, w: number, h: number): Uint8Array {
  const TS = 90000;
  const durs = chunks.map((c) => Math.max(1, Math.round((c.dur * TS) / 1e6)));
  const total = durs.reduce((a, b) => a + b, 0);
  const ms = Math.round((total / TS) * 1000);
  /* sample durations, run-length */
  const runs: [number, number][] = [];
  for (const d of durs) {
    const r = runs[runs.length - 1];
    if (r && r[1] === d) r[0]++;
    else runs.push([1, d]);
  }
  const keys = chunks.flatMap((c, i) => (c.key ? [i + 1] : []));
  const moov = (offset: number) =>
    box('moov',
      full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(ms), u32(0x00010000), u16(0x0100), u16(0), zeros(8), MATRIX, zeros(24), u32(2)),
      box('trak',
        full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(ms), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(w << 16), u32(h << 16)),
        box('mdia',
          full('mdhd', 0, 0, u32(0), u32(0), u32(TS), u32(total), u16(0x55c4), u16(0)),
          full('hdlr', 0, 0, u32(0), enc.encode('vide'), zeros(12), enc.encode('VideoHandler\0')),
          box('minf',
            full('vmhd', 0, 1, u16(0), zeros(6)),
            box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
            box('stbl',
              full('stsd', 0, 0, u32(1),
                box('avc1', zeros(6), u16(1), u16(0), u16(0), zeros(12), u16(w), u16(h), u32(0x00480000), u32(0x00480000), u32(0), u16(1), zeros(32), u16(0x0018), u16(0xffff), box('avcC', avcC))),
              full('stts', 0, 0, u32(runs.length), ...runs.flatMap(([n, d]) => [u32(n), u32(d)])),
              full('stss', 0, 0, u32(keys.length), ...keys.map(u32)),
              full('stsc', 0, 0, u32(1), u32(1), u32(chunks.length), u32(1)),
              full('stsz', 0, 0, u32(0), u32(chunks.length), ...chunks.map((c) => u32(c.data.length))),
              full('stco', 0, 0, u32(1), u32(offset)),
            ),
          ),
        ),
      ),
    );
  const ftyp = box('ftyp', enc.encode('isom'), u32(512), enc.encode('isomiso2avc1mp41'));
  const head = ftyp.length + moov(0).length;
  const data = cat(chunks.map((c) => c.data));
  return cat([ftyp, moov(head + 8), u32(8 + data.length), enc.encode('mdat'), data]);
}

/* ---------- WebM ---------- */
/* an element ID as written (its marker bits included) */
const id = (v: number) => {
  const b: number[] = [];
  for (let x = v; x > 0; x = Math.floor(x / 256)) b.unshift(x & 255);
  return Uint8Array.from(b);
};
/* a size: the fewest bytes with the length marker */
const vsize = (n: number) => {
  let w = 1;
  while (w < 8 && n >= 2 ** (7 * w) - 1) w++;
  const out = new Uint8Array(w);
  let x = n;
  for (let i = w - 1; i >= 0; i--) {
    out[i] = x % 256;
    x = Math.floor(x / 256);
  }
  out[0] |= 1 << (8 - w);
  return out;
};
const el = (eid: number, ...body: Uint8Array[]) => {
  const inner = cat(body);
  return cat([id(eid), vsize(inner.length), inner]);
};
const uint = (eid: number, v: number) => {
  const b: number[] = [];
  for (let x = v; x > 0 || !b.length; x = Math.floor(x / 256)) b.unshift(x & 255);
  return el(eid, Uint8Array.from(b));
};
const str = (eid: number, s: string) => el(eid, enc.encode(s));
const f64 = (eid: number, v: number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v);
  return el(eid, b);
};

/* A WebM: `codec` V_VP9 or V_VP8. */
export function muxWebm(chunks: readonly MuxChunk[], codec: 'V_VP9' | 'V_VP8', w: number, h: number): Uint8Array {
  const ebml = el(0x1a45dfa3, uint(0x4286, 1), uint(0x42f7, 1), uint(0x42f2, 4), uint(0x42f3, 8), str(0x4282, 'webm'), uint(0x4287, 4), uint(0x4285, 2));
  const last = chunks[chunks.length - 1];
  const ms = last ? (last.ts + last.dur) / 1000 : 0;
  const info = el(0x1549a966, uint(0x2ad7b1, 1_000_000), str(0x4d80, 'TagBalls'), str(0x5741, 'TagBalls'), f64(0x4489, ms));
  const tracks = el(0x1654ae6b, el(0xae, uint(0xd7, 1), uint(0x73c5, 1), uint(0x83, 1), str(0x86, codec), el(0xe0, uint(0xb0, w), uint(0xba, h))));
  const clusters: Uint8Array[] = [];
  let blocks: Uint8Array[] = [];
  let base = 0;
  const flush = () => {
    if (blocks.length) clusters.push(el(0x1f43b675, uint(0xe7, base), ...blocks));
    blocks = [];
  };
  for (const c of chunks) {
    const t = Math.round(c.ts / 1000);
    /* a new Cluster at each key frame, or before a block's time would overflow 16 bits */
    if (!blocks.length || c.key || t - base > 30_000) {
      flush();
      base = t;
    }
    const rel = t - base;
    blocks.push(el(0xa3, Uint8Array.of(0x81, (rel >> 8) & 255, rel & 255, c.key ? 0x80 : 0), c.data));
  }
  flush();
  return cat([ebml, el(0x18538067, info, tracks, ...clusters)]);
}
