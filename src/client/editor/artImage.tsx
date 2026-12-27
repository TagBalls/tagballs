/* Photos in map art: the upload dialog (the Map art tool's Photo, artTool.tsx). Pick or drop an image, turn it in
 quarter turns, drag on it to crop, set its size on the map and a fine turn, then Place: it's resized (at most
 IMG_MAX_SIDE a side) and re-encoded as WebP (JPEG where the browser can't make WebP) under IMG_MAX_BYTES here in the
 browser, uploaded (server/mapImages.ts), and the tool waits for a click on the map to put it down. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IMG_MAX_BYTES, IMG_MAX_SIDE, MAP_IMG_BYTES, MAP_IMG_MAX, imgBytesOf } from '../../shared/mapImages';
import { api } from '../lib/api';
import { primeArtImage } from '../game/artImages';

export interface Placing { id: string; w: number; h: number; r: number }
type Box = { x: number; y: number; w: number; h: number };

/* the source turned by quarter turns, and kept to a size a browser handles well */
function turned(img: HTMLImageElement | HTMLCanvasElement, quarter: number): HTMLCanvasElement {
  const sw = img.width, sh = img.height, k = Math.min(1, 2048 / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k));
  const odd = quarter % 2 === 1;
  const c = document.createElement('canvas');
  c.width = odd ? h : w;
  c.height = odd ? w : h;
  const g = c.getContext('2d')!;
  g.translate(c.width / 2, c.height / 2);
  g.rotate((quarter * Math.PI) / 2);
  g.drawImage(img, -w / 2, -h / 2, w, h);
  return c;
}

const toBlob = (c: HTMLCanvasElement, type: string, q: number) => new Promise<Blob | null>((ok) => c.toBlob(ok, type, q));

/* the crop, at most IMG_MAX_SIDE a side, as small a WebP (or JPEG) as fits IMG_MAX_BYTES */
async function encodeImage(src: HTMLCanvasElement, crop: Box): Promise<Blob> {
  let k = Math.min(1, IMG_MAX_SIDE / Math.max(crop.w, crop.h));
  for (let round = 0; round < 6; round++) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(crop.w * k));
    c.height = Math.max(1, Math.round(crop.h * k));
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, crop.x, crop.y, crop.w, crop.h, 0, 0, c.width, c.height);
    for (const q of [0.86, 0.78, 0.7, 0.6, 0.5]) {
      let b = await toBlob(c, 'image/webp', q);
      if (!b || b.type !== 'image/webp') b = await toBlob(c, 'image/jpeg', q);
      if (b && b.size <= IMG_MAX_BYTES) return b;
    }
    k *= 0.75;
  }
  throw new Error('That image is too detailed to fit. Crop it smaller.');
}

async function toBase64(b: Blob) {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function uploadImage(b: Blob): Promise<{ id: string; w: number; h: number }> {
  const r = await api<{ id: string; w: number; h: number }>('/map-images', { method: 'POST', body: { file: await toBase64(b) } });
  primeArtImage(r.id, URL.createObjectURL(b));
  return r;
}

const PW = 440, PH = 300;
function ITurn({ right }: { right?: boolean }) {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden style={right ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M4 12a8 8 0 1 0 2.3-5.7" />
      <path d="M4 4v4h4" />
    </svg>
  );
}

export function ImageDialog({ used, mapW, onPlace, onClose }: { used: string[]; mapW: number; onPlace: (p: Placing) => void; onClose: () => void }) {
  const [src, setSrc] = useState<HTMLImageElement | null>(null);
  const [quarter, setQuarter] = useState(0);
  const [crop, setCrop] = useState<Box | null>(null);
  const [size, setSize] = useState(() => Math.max(2, Math.min(12, Math.round(mapW / 3))));
  const [turn, setTurn] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const can = useRef<HTMLCanvasElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const tc = useMemo(() => (src ? turned(src, quarter) : null), [src, quarter]);
  const tcRef = useRef(tc);
  tcRef.current = tc;
  const box = crop ?? (tc ? { x: 0, y: 0, w: tc.width, h: tc.height } : null);
  /* the preview's scale and offset */
  const fit = tc ? Math.min(PW / tc.width, PH / tc.height) : 1;
  const ox = tc ? (PW - tc.width * fit) / 2 : 0, oy = tc ? (PH - tc.height * fit) / 2 : 0;
  const bytesUsed = used.reduce((n, id) => n + imgBytesOf(id), 0);
  const full = used.length >= MAP_IMG_MAX || bytesUsed + 60_000 > MAP_IMG_BYTES;

  const open = (f: File | undefined | null) => {
    if (!f) return;
    if (!/^image\/(png|jpeg|webp|gif|bmp|avif)$/.test(f.type)) return setErr('Use a PNG, JPEG or WebP image.');
    if (f.size > 25e6) return setErr('That file is too big.');
    setErr('');
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      setSrc(img);
      setQuarter(0);
      setCrop(null);
    };
    img.onerror = () => setErr('That image could not be read.');
    img.src = url;
  };

  useEffect(() => {
    const c = can.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = PW * dpr;
    c.height = PH * dpr;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, PW, PH);
    if (!tc || !box) return;
    g.drawImage(tc, ox, oy, tc.width * fit, tc.height * fit);
    /* outside the crop: dimmed */
    const bx = ox + box.x * fit, by = oy + box.y * fit, bw = box.w * fit, bh = box.h * fit;
    g.fillStyle = 'rgba(6,10,22,0.62)';
    g.beginPath();
    g.rect(0, 0, PW, PH);
    g.rect(bx, by, bw, bh);
    g.fill('evenodd');
    g.strokeStyle = '#ffd23f';
    g.lineWidth = 1.5;
    g.setLineDash([5, 3]);
    g.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
    g.setLineDash([]);
  });

  const at = (e: React.PointerEvent) => {
    const r = can.current!.getBoundingClientRect(), t = tcRef.current!, k = PW / Math.max(1, r.width);
    return { x: Math.max(0, Math.min(t.width, ((e.clientX - r.left) * k - ox) / fit)), y: Math.max(0, Math.min(t.height, ((e.clientY - r.top) * k - oy) / fit)) };
  };
  const down = (e: React.PointerEvent) => {
    if (!tc) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = at(e);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = at(e);
    setCrop({ x: Math.min(d.x, p.x), y: Math.min(d.y, p.y), w: Math.abs(p.x - d.x), h: Math.abs(p.y - d.y) });
  };
  const up = () => {
    drag.current = null;
    if (crop && (crop.w * fit < 8 || crop.h * fit < 8)) setCrop(null);
  };

  const place = async () => {
    if (!tc || !box || busy) return;
    if (full) return setErr(`A map holds ${MAP_IMG_MAX} photos, ${MAP_IMG_BYTES / 1e6} MB together.`);
    setBusy(true);
    setErr('');
    try {
      const blob = await encodeImage(tc, { x: Math.round(box.x), y: Math.round(box.y), w: Math.max(1, Math.round(box.w)), h: Math.max(1, Math.round(box.h)) });
      if (bytesUsed + blob.size > MAP_IMG_BYTES) throw new Error(`A map's photos can be ${MAP_IMG_BYTES / 1e6} MB together. Crop this one smaller.`);
      const r = await uploadImage(blob);
      onPlace({ id: r.id, w: size, h: Math.round(((size * r.h) / r.w) * 32) / 32, r: ((turn % 360) + 360) % 360 });
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="ai-back tbe-tips-scope"
      onPointerDown={(e) => e.target === e.currentTarget && !busy && onClose()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' && !busy) onClose();
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        open(e.dataTransfer.files?.[0]);
      }}
    >
      <div className="panel ai-box" role="dialog" aria-modal="true" aria-label="Add a photo" data-testid="art-image-dialog">
        <h3>Add a photo</h3>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden data-testid="art-image-file" onChange={(e) => open(e.target.files?.[0])} />
        {!src ? (
          <button className="ai-drop" onClick={() => file.current?.click()} data-tip="Opens a picture from your device. It's shrunk and compressed before upload.">
            <b>Choose an image</b>
            <span className="muted small">or drop one here. PNG, JPEG or WebP.</span>
          </button>
        ) : (
          <>
            <canvas ref={can} className="ai-prev" style={{ width: '100%', maxWidth: PW, aspectRatio: `${PW} / ${PH}` }} onPointerDown={down} onPointerMove={move} onPointerUp={up} data-testid="art-image-crop" data-tip="Drag a box to keep only that part of the picture." />
            <p className="muted small ai-tip">Drag on the image to crop.</p>
            <div className="cad-row ai-row">
              <button className="btn sm" onClick={() => { setQuarter((quarter + 3) % 4); setCrop(null); }} data-tip="Turns the picture a quarter turn left. Clears the crop." aria-label="Turn left"><ITurn /></button>
              <button className="btn sm" onClick={() => { setQuarter((quarter + 1) % 4); setCrop(null); }} data-tip="Turns the picture a quarter turn right. Clears the crop." aria-label="Turn right"><ITurn right /></button>
              <button className="btn sm" disabled={!crop} onClick={() => setCrop(null)} data-tip="Drops the crop and keeps the whole picture.">Full image</button>
              <button className="btn sm ghost" onClick={() => file.current?.click()} data-tip="Picks a different picture instead.">Other image</button>
            </div>
            <label className="art-slider" data-tip="How wide the photo is on the map, in tiles. Its height follows the shape."><span>Width</span><input type="range" min={1} max={Math.max(4, Math.min(80, mapW))} step={0.5} value={size} onChange={(e) => setSize(Number(e.target.value))} data-testid="art-image-size" /><em>{size}</em></label>
            <label className="art-slider" data-tip="Turns the photo on the map, from -180° to 180°."><span>Turn</span><input type="range" min={-180} max={180} step={1} value={turn} onChange={(e) => setTurn(Number(e.target.value))} /><em>{turn}°</em></label>
          </>
        )}
        <p className="muted small">{used.length} of {MAP_IMG_MAX} photos on this map · {(bytesUsed / 1e6).toFixed(1)} of {MAP_IMG_BYTES / 1e6} MB</p>
        {err && <p className="form-err">{err}</p>}
        <div className="ai-btns">
          <button className="btn" disabled={busy} onClick={onClose} data-tip="Closes without adding a photo · Esc">Cancel</button>
          <button className="btn primary" disabled={!src || busy || full} onClick={() => void place()} data-testid="art-image-place" data-tip="Uploads the photo, then click the map to put it down.">{busy ? 'Uploading…' : 'Place'}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
