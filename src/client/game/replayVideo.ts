
interface VideoFormat {
  mime: string;
  ext: 'mp4' | 'webm';
}

/* with sound first, then without */
const FORMATS: VideoFormat[] = [
  { mime: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4' },
  { mime: 'video/mp4;codecs=avc1', ext: 'mp4' },
  { mime: 'video/mp4', ext: 'mp4' },
  { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' },
  { mime: 'video/webm;codecs=vp8,opus', ext: 'webm' },
  { mime: 'video/webm;codecs=vp9', ext: 'webm' },
  { mime: 'video/webm;codecs=vp8', ext: 'webm' },
  { mime: 'video/webm', ext: 'webm' },
];

function videoFormat(withSound: boolean): VideoFormat | null {
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement === 'undefined' || !('captureStream' in HTMLCanvasElement.prototype)) return null;
  const ok = (m: string) => {
    try {
      return MediaRecorder.isTypeSupported(m);
    } catch {
      return false;
    }
  };
  const list = withSound ? FORMATS : FORMATS.filter((f) => !/mp4a|opus/.test(f.mime));
  return list.find((f) => ok(f.mime)) ?? null;
}

/* the Save video button shows only where this is true */
export const canSaveVideo = () => videoFormat(false) !== null;
/* Export (faster than real time) can be tried: WebCodecs' encoder and frames (game/videoExport.ts checks the codecs) */
export const canExportVideoFast = () => typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined' && typeof HTMLCanvasElement !== 'undefined';

/* the canvas's size, capped to 1920×1080 (1080×1920 standing up), even numbers for H.264 */
export function videoSize(w: number, h: number) {
  const k = Math.min(1, 1920 / Math.max(w, h), 1080 / Math.min(w, h));
  const even = (v: number) => Math.max(2, Math.round((v * k) / 2) * 2);
  return { w: even(w), h: even(h) };
}

export interface Overlay {
  red: number;
  blue: number;
  /* the clock's text: 2:41, Overtime, Final */
  clock: string;
  /* the clock is in its last 10 seconds */
  hurry: boolean;
  colors: { red: string; blue: string };
}

export class VideoRecorder {
  readonly canvas = document.createElement('canvas');
  private g: CanvasRenderingContext2D;
  private rec: MediaRecorder;
  private chunks: Blob[] = [];
  private stopped: Promise<Blob>;
  private cancelled = false;
  readonly format: VideoFormat;

  constructor(private src: HTMLCanvasElement, fps: number, sound: MediaStream | null) {
    const size = videoSize(src.width, src.height);
    this.canvas.width = size.w;
    this.canvas.height = size.h;
    this.g = this.canvas.getContext('2d', { alpha: false })!;
    const format = videoFormat(!!sound) ?? videoFormat(false)!;
    this.format = format;
    const video = this.canvas.captureStream(fps);
    const tracks = [...video.getVideoTracks()];
    if (sound && /mp4a|opus/.test(format.mime)) tracks.push(...sound.getAudioTracks());
    /* flat colors encode small: about 5 Mbps at 1080p60 */
    const bps = Math.round(Math.max(1.5e6, Math.min(6e6, size.w * size.h * fps * 0.04)));
    this.rec = new MediaRecorder(new MediaStream(tracks), { mimeType: format.mime, videoBitsPerSecond: bps, audioBitsPerSecond: 128000 });
    this.rec.ondataavailable = (e) => {
      if (e.data.size) this.chunks.push(e.data);
    };
    this.stopped = new Promise((res, rej) => {
      this.rec.onstop = () => (this.cancelled ? rej(new Error('cancelled')) : res(new Blob(this.chunks, { type: format.mime.split(';')[0] })));
      this.rec.onerror = () => rej(new Error('recorder error'));
    });
  }

  start() {
    this.rec.start(1000);
  }

  /* a hidden tab draws nothing: pause rather than fill the video with one still frame */
  hold(on: boolean) {
    if (on && this.rec.state === 'recording') this.rec.pause();
    else if (!on && this.rec.state === 'paused') this.rec.resume();
  }

  /* after the game canvas has drawn this frame */
  frame(o: Overlay) {
    const { g, canvas: c } = this;
    g.drawImage(this.src, 0, 0, c.width, c.height);
    drawOverlay(g, c.width, c.height, o);
  }

  stop(): Promise<Blob> {
    if (this.rec.state !== 'inactive') this.rec.stop();
    return this.stopped;
  }

  cancel() {
    this.cancelled = true;
    this.stopped.catch(() => {});
    if (this.rec.state !== 'inactive') this.rec.stop();
  }
}

/* the score and clock, top center, like the game's score bar */
export function drawOverlay(g: CanvasRenderingContext2D, w: number, h: number, o: Overlay) {
  const u = Math.max(0.6, Math.min(w, h) / 720);
  const big = Math.round(30 * u), small = Math.round(18 * u);
  const pillH = Math.round(46 * u), pad = Math.round(18 * u), gap = Math.round(16 * u);
  const display = '"Space Grotesk Variable", "Inter Variable", system-ui, sans-serif';
  g.save();
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.font = `700 ${big}px ${display}`;
  const rw = Math.max(g.measureText(String(o.red)).width, 28 * u), bw = Math.max(g.measureText(String(o.blue)).width, 28 * u);
  g.font = `700 ${small}px ${display}`;
  const cw = Math.max(g.measureText(o.clock).width, 70 * u);
  const pillW = pad * 2 + rw + bw + cw + gap * 2;
  const x = (w - pillW) / 2, y = Math.round(14 * u);
  g.fillStyle = 'rgba(10, 14, 24, 0.72)';
  g.beginPath();
  g.roundRect(x, y, pillW, pillH, pillH / 2);
  g.fill();
  g.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  g.lineWidth = Math.max(1, u);
  g.stroke();
  const cy = y + pillH / 2;
  g.font = `700 ${big}px ${display}`;
  g.fillStyle = o.colors.red;
  g.fillText(String(o.red), x + pad + rw / 2, cy);
  g.fillStyle = o.colors.blue;
  g.fillText(String(o.blue), x + pillW - pad - bw / 2, cy);
  g.font = `700 ${small}px ${display}`;
  g.fillStyle = o.hurry ? '#ff4d6d' : '#eef2ff';
  g.fillText(o.clock, x + pad + rw + gap + cw / 2, cy);
  g.restore();
}

export function videoName(mapName: string, date: number, ext: string) {
  const map = mapName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'replay';
  const d = new Date(date);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `tagballs-${map}-${day}.${ext}`;
}

export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
