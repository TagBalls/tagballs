/* Images in forum posts, the browser's half (off: shared/forumImagesLive.ts). A picked, pasted or dropped file is
   drawn to a canvas, turned upright by its own orientation, at most FORUM_IMG_MAX_SIDE a side, and re-encoded as WebP
   (JPEG on a white ground where the browser can't make WebP) under FORUM_IMG_MAX_BYTES, smaller and smaller until it
   fits. Only those new bytes leave the page, so nothing from the original file (its camera data, its place) goes with
   them; the forum checks them again anyway (shared/forumImages.ts cleanImage). */
import { FORUM_IMG_MAX_BYTES, FORUM_IMG_MAX_SIDE } from '../../shared/forumImages';

let webpOk: boolean | null = null;
function canWebp() {
  if (webpOk === null) {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    webpOk = c.toDataURL('image/webp').startsWith('data:image/webp');
  }
  return webpOk;
}

const toBlob = (c: HTMLCanvasElement, type: string, q: number) => new Promise<Blob | null>((ok) => c.toBlob(ok, type, q));

export async function encodeForumImage(file: Blob): Promise<Blob> {
  if (!/^image\//.test(file.type)) throw new Error('Use an image file.');
  if (file.size > 30e6) throw new Error('That file is too big.');
  let src: ImageBitmap;
  try {
    src = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('That image couldn’t be read.');
  }
  try {
    const webp = canWebp();
    const type = webp ? 'image/webp' : 'image/jpeg';
    let k = Math.min(1, FORUM_IMG_MAX_SIDE / Math.max(src.width, src.height));
    for (let round = 0; round < 6; round++) {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(src.width * k));
      c.height = Math.max(1, Math.round(src.height * k));
      const g = c.getContext('2d')!;
      if (!webp) {
        g.fillStyle = '#fff';
        g.fillRect(0, 0, c.width, c.height);
      }
      g.imageSmoothingQuality = 'high';
      g.drawImage(src, 0, 0, c.width, c.height);
      for (const q of [0.85, 0.78, 0.7, 0.6, 0.5]) {
        const b = await toBlob(c, type, q);
        if (b && b.type === type && b.size <= FORUM_IMG_MAX_BYTES) return b;
      }
      k *= 0.75;
    }
  } finally {
    src.close();
  }
  throw new Error('That image is too detailed. Try a smaller one.');
}

/* the encoded file to the forum (the body is the file itself, sent as its image type) */
export async function uploadForumImage(b: Blob): Promise<{ id: string; w: number; h: number }> {
  const res = await fetch('/api/forum/images', { method: 'POST', body: b, headers: { 'content-type': b.type }, credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Upload failed (${res.status}).`);
  return data as { id: string; w: number; h: number };
}
