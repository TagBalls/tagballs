/* Images in forum posts (forums-2; off: shared/forumImagesLive.ts): the numbers and the byte checks the browser, the
   forum and the tests share.

   An image is uploaded first (the browser re-encodes it: client/ui/forumImageUpload.ts) and named in the post by a line
   of its own, `![](img:<id>)` (an optional few words in the brackets are its alt text). The id is 24 random hex digits
   the forum hands out (server/forumImages.ts), never a hash (it would tell anyone holding a file whether it was
   posted) and never an address: no image from anywhere else is ever drawn.

   Bytes: WebP (or JPEG, where a browser can't make WebP) only, at most FORUM_IMG_MAX_SIDE a side and
   FORUM_IMG_MAX_BYTES. The forum never decodes pictures (a Worker has no image decoder); it reads the container,
   keeps only the chunks or markers that draw the picture and drops everything else (EXIF, XMP, colour profiles,
   comments, anything after the end), so what is kept is rebuilt from known parts: cleanImage. */

export const FORUM_IMG_MAX_SIDE = 1600;
export const FORUM_IMG_MAX_BYTES = 300_000;
export const FORUM_IMG_PER_POST = 4;
/* uploads an account may make in 24 hours (deleting one doesn't give it back) */
export const FORUM_IMG_PER_DAY = 10; /* example value */
/* a JPEG: at most this many scans (a progressive one from a camera or editor has about 10; thousands is how a small
   file makes every viewer's browser decode the picture thousands of times) and this many table segments */
const JPEG_SCANS_MAX = 64;
const JPEG_TABLES_MAX = 32;

const FORUM_IMG_ID_RE = /^[0-9a-f]{24}$/;
export const isForumImgId = (v: unknown): v is string => typeof v === 'string' && FORUM_IMG_ID_RE.test(v);
export const forumImgUrl = (id: string) => `/api/forum/img/${id}`;
/* a line that is an image: its alt words and id */
export const FORUM_IMG_LINE = /^!\[([^\]\n]{0,100})\]\(img:([0-9a-f]{24})\)\s*$/;
export const forumImgLine = (id: string) => `![](img:${id})`;

export type ForumImgType = 'webp' | 'jpeg';
export const FORUM_IMG_MIME: Record<ForumImgType, string> = { webp: 'image/webp', jpeg: 'image/jpeg' };

type CleanImage = { bytes: Uint8Array; type: ForumImgType; w: number; h: number };

const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
const u32le = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];

/* the picture's size as its bitstream says (a VP8 key frame or a VP8L header), or null */
function bitstreamSize(fourcc: string, d: Uint8Array): { w: number; h: number } | null {
  if (fourcc === 'VP8 ') {
    /* frame tag (3 bytes, bit 0 clear: a key frame), start code 9d 01 2a, then 14-bit sizes */
    if (d.length < 10 || (d[0] & 1) !== 0 || d[3] !== 0x9d || d[4] !== 0x01 || d[5] !== 0x2a) return null;
    return { w: (d[6] | (d[7] << 8)) & 0x3fff, h: (d[8] | (d[9] << 8)) & 0x3fff };
  }
  if (fourcc === 'VP8L') {
    if (d.length < 5 || d[0] !== 0x2f) return null;
    /* version: the top 3 bits of the fifth byte, 0 */
    if (d[4] >> 5 !== 0) return null;
    return { w: 1 + (((d[2] & 0x3f) << 8) | d[1]), h: 1 + (((d[4] & 0x0f) << 10) | (d[3] << 2) | ((d[2] & 0xc0) >> 6)) };
  }
  return null;
}

type Res = CleanImage | { error: string };

/* WebP: a RIFF file of chunks. Kept: the picture (one lossy VP8; lossless VP8L is refused) and, for a picture with see-through parts, its
   ALPH chunk behind a VP8X header whose flags say alpha only. Animations are refused; every other chunk dropped. */
function cleanWebp(b: Uint8Array): Res {
  if (b.length < 20 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return { error: 'bad' };
  const end = Math.min(b.length, 8 + u32le(b, 4));
  let i = 12;
  let vp8x: Uint8Array | null = null, alph: Uint8Array | null = null, pic: { fourcc: string; d: Uint8Array } | null = null;
  while (i + 8 <= end) {
    const fourcc = ascii(b, i, 4), size = u32le(b, i + 4);
    if (i + 8 + size > end) return { error: 'bad' };
    const d = b.subarray(i + 8, i + 8 + size);
    if (fourcc === 'ANIM' || fourcc === 'ANMF') return { error: 'Moving images can’t be posted.' };
    if (fourcc === 'VP8X') {
      if (vp8x || pic || size < 10) return { error: 'bad' };
      vp8x = d;
    } else if (fourcc === 'ALPH') {
      if (alph || pic) return { error: 'bad' };
      alph = d;
    } else if (fourcc === 'VP8 ') {
      if (pic) return { error: 'bad' };
      pic = { fourcc, d };
    } else if (fourcc === 'VP8L') {
      /* lossless: browsers' canvases make lossy WebP, so a lossless one didn't come from our page */
      return { error: 'bad' };
    }
    /* ICCP, EXIF, XMP and anything unknown: dropped */
    i += 8 + size + (size & 1);
  }
  if (!pic) return { error: 'bad' };
  const s = bitstreamSize(pic.fourcc, pic.d);
  if (!s) return { error: 'bad' };
  if (vp8x) {
    /* the canvas must be the picture: a small canvas over a huge bitstream is how a decoder gets fooled */
    if ((vp8x[0] & 0x02) !== 0) return { error: 'Moving images can’t be posted.' };
    if (1 + u24le(vp8x, 4) !== s.w || 1 + u24le(vp8x, 7) !== s.h) return { error: 'bad' };
  }
  const chunk = (fourcc: string, d: Uint8Array) => {
    const out = new Uint8Array(8 + d.length + (d.length & 1));
    for (let k = 0; k < 4; k++) out[k] = fourcc.charCodeAt(k);
    new DataView(out.buffer).setUint32(4, d.length, true);
    out.set(d, 8);
    return out;
  };
  const parts: Uint8Array[] = [];
  /* alpha needs the VP8X header (with lossy VP8); lossless VP8L carries its own */
  if (alph && pic.fourcc === 'VP8 ') {
    const x = new Uint8Array(10);
    x[0] = 0x10;
    const dv = new DataView(x.buffer);
    dv.setUint16(4, (s.w - 1) & 0xffff, true);
    x[6] = ((s.w - 1) >> 16) & 0xff;
    dv.setUint16(7, (s.h - 1) & 0xffff, true);
    x[9] = ((s.h - 1) >> 16) & 0xff;
    parts.push(chunk('VP8X', x), chunk('ALPH', alph));
  }
  parts.push(chunk(pic.fourcc, pic.d));
  const body = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(12 + body);
  out.set([0x52, 0x49, 0x46, 0x46], 0);
  new DataView(out.buffer).setUint32(4, 4 + body, true);
  out.set([0x57, 0x45, 0x42, 0x50], 8);
  let o = 12;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return { bytes: out, type: 'webp', ...s };
}

/* JPEG: markers. Kept: the tables (DQT, DHT, DRI), the one frame header (SOF), each scan with its coded data, the end.
   Dropped: every APPn (EXIF, XMP, ICC, JFIF, Adobe) and comments. Anything after the end: cut. Refused: any other
   marker; a frame other than baseline, extended or progressive Huffman (SOF0, SOF1, SOF2); a frame of other than 1 or
   3 components; more than JPEG_SCANS_MAX scans or JPEG_TABLES_MAX table segments. */
function cleanJpeg(b: Uint8Array): Res {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return { error: 'bad' };
  const keep: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2, size: { w: number; h: number } | null = null, scans = 0, tables = 0;
  for (;;) {
    if (i + 2 > b.length || b[i] !== 0xff) return { error: 'bad' };
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd9) {
      keep.push(b.subarray(i, i + 2));
      break;
    }
    if (i + 4 > b.length) return { error: 'bad' };
    const len = u16be(b, i + 2);
    if (len < 2 || i + 2 + len > b.length) return { error: 'bad' };
    const seg = b.subarray(i, i + 2 + len);
    if ((m >= 0xe0 && m <= 0xef) || m === 0xfe) {
      /* metadata: dropped */
    } else if (m === 0xdb || m === 0xc4 || m === 0xdd) {
      if (++tables > JPEG_TABLES_MAX) return { error: 'bad' };
      keep.push(seg);
    } else if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      /* precision, height, width, then the number of components (Nf) and 3 bytes each */
      if (size || len < 8) return { error: 'bad' };
      const nf = b[i + 9];
      if ((nf !== 1 && nf !== 3) || len !== 8 + 3 * nf) return { error: 'bad' };
      size = { h: u16be(b, i + 5), w: u16be(b, i + 7) };
      keep.push(seg);
    } else if (m === 0xda) {
      if (!size || scans >= JPEG_SCANS_MAX) return { error: 'bad' };
      /* the scan's coded data runs to the next marker that isn't a stuffed 00 or a restart (D0 to D7) */
      let j = i + 2 + len;
      while (j + 1 < b.length && !(b[j] === 0xff && b[j + 1] !== 0x00 && !(b[j + 1] >= 0xd0 && b[j + 1] <= 0xd7) && b[j + 1] !== 0xff)) j++;
      if (j + 1 >= b.length) return { error: 'bad' };
      keep.push(b.subarray(i, j));
      scans++;
      i = j;
      continue;
    } else return { error: 'bad' };
    i += 2 + len;
  }
  if (!size || !scans) return { error: 'bad' };
  const n = keep.reduce((k, p) => k + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of keep) {
    out.set(p, o);
    o += p.length;
  }
  return { bytes: out, type: 'jpeg', ...size };
}

/* The kept form of an uploaded file, or why it can't be posted. */
export function cleanImage(b: Uint8Array): Res {
  if (!b.length) return { error: 'No image.' };
  if (b.length > FORUM_IMG_MAX_BYTES) return { error: `Images are ${FORUM_IMG_MAX_BYTES / 1000} KB at most.` };
  const r = b[0] === 0xff ? cleanJpeg(b) : cleanWebp(b);
  if ('error' in r) return r.error === 'bad' ? { error: 'Use a WebP or JPEG image.' } : r;
  if (!r.w || !r.h) return { error: 'That image has no size.' };
  if (r.w > FORUM_IMG_MAX_SIDE || r.h > FORUM_IMG_MAX_SIDE) return { error: `Images are ${FORUM_IMG_MAX_SIDE} px a side at most.` };
  return r;
}
