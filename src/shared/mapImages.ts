/* Photos in map art (MapDef.art items of kind 'img', shared/mapArt.ts): the numbers and checks the browser, the
 server and the renderer share. The picture itself is never in the map: an item holds its id, and the bytes live on
 the server (server/mapImages.ts), served at imgUrl(id).

 An id is the first 16 hex digits of the file's SHA-256, a dash, and the file's size in bytes in base 36. The size
 rides in the id so a map's total can be checked without a lookup (cleanArt), and a forged size names no file. */

/* each picture: at most this many pixels a side, and this many bytes once re-encoded */
export const IMG_MAX_SIDE = 1024;
export const IMG_MAX_BYTES = 300_000;
/* a map: at most this many different pictures, this many bytes together */
export const MAP_IMG_MAX = 8;
export const MAP_IMG_BYTES = 2_000_000;
/* an account: pictures kept at most (removing them from maps doesn't free them) */
export const IMG_PER_USER = 200;
const IMG_TYPES = ['webp', 'png', 'jpeg'] as const;
export type ImgType = (typeof IMG_TYPES)[number];

const IMG_ID_RE = /^[0-9a-f]{16}-[0-9a-z]{1,4}$/;
export const isImgId = (v: unknown): v is string => typeof v === 'string' && IMG_ID_RE.test(v);
/* the bytes an id says its file has (0 for a bad id) */
export const imgBytesOf = (id: string) => (isImgId(id) ? parseInt(id.slice(17), 36) || 0 : 0);
export const imgUrl = (id: string) => `/api/map-images/${id}`;
export const imgIdOf = (sha256Hex: string, size: number) => `${sha256Hex.slice(0, 16)}-${size.toString(36)}`;

/* every picture a map's art uses, once each, in order */
export function imageIdsOf(art: { layers?: { items?: { k?: string; im?: string }[] }[] } | null | undefined): string[] {
  const out = new Set<string>();
  for (const L of art?.layers ?? []) for (const it of L.items ?? []) if (it.k === 'img' && isImgId(it.im)) out.add(it.im);
  return [...out];
}

/* A file's type and size in pixels from its first bytes, or null when it isn't a PNG, JPEG or WebP we can read. */
export function sniffImage(b: Uint8Array): { type: ImgType; w: number; h: number } | null {
  const u16be = (i: number) => (b[i] << 8) | b[i + 1];
  const u32be = (i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  const u24le = (i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
  const ascii = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  if (b.length >= 24 && b[0] === 0x89 && ascii(1, 3) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a && ascii(12, 4) === 'IHDR') {
    return { type: 'png', w: u32be(16), h: u32be(20) };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      /* padding, and markers with no length */
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = u16be(i + 2);
      if (len < 2) return null;
      /* start of frame (not DHT C4, JPG C8, DAC CC) */
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: 'jpeg', w: u16be(i + 7), h: u16be(i + 5) };
      if (m === 0xda || m === 0xd9) return null;
      i += 2 + len;
    }
    return null;
  }
  if (b.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const chunk = ascii(12, 4);
    if (chunk === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { type: 'webp', w: (b[26] | (b[27] << 8)) & 0x3fff, h: (b[28] | (b[29] << 8)) & 0x3fff };
    if (chunk === 'VP8L' && b[20] === 0x2f) {
      const b1 = b[22], b2 = b[23], b3 = b[24];
      return { type: 'webp', w: 1 + (((b1 & 0x3f) << 8) | b[21]), h: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
    }
    if (chunk === 'VP8X') return { type: 'webp', w: 1 + u24le(24), h: 1 + u24le(27) };
    return null;
  }
  return null;
}
export const IMG_MIME: Record<ImgType, string> = { webp: 'image/webp', png: 'image/png', jpeg: 'image/jpeg' };

/* why a file can't be a map picture, or null */
export function imageProblem(b: Uint8Array): string | null {
  if (!b.length) return 'No image.';
  if (b.length > IMG_MAX_BYTES) return `Images are ${IMG_MAX_BYTES / 1000} KB at most.`;
  const s = sniffImage(b);
  if (!s) return 'Use a PNG, JPEG or WebP image.';
  if (!s.w || !s.h) return 'That image has no size.';
  if (s.w > IMG_MAX_SIDE || s.h > IMG_MAX_SIDE) return `Images are ${IMG_MAX_SIDE} px a side at most.`;
  return null;
}
