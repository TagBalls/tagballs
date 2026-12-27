import { drawOverlay, videoSize, type Overlay } from './replayVideo';
import { muxMp4, muxWebm, type MuxChunk } from './videoMux';

/* H.264, the highest profile first; then VP9 and VP8 */
const H264 = ['avc1.640033', 'avc1.64002a', 'avc1.640028', 'avc1.4d002a', 'avc1.4d0028', 'avc1.42e02a', 'avc1.42e01f', 'avc1.42001f'];
const VPX: [string, 'V_VP9' | 'V_VP8'][] = [['vp09.00.41.08', 'V_VP9'], ['vp09.00.40.08', 'V_VP9'], ['vp8', 'V_VP8']];

/* the browser can export fast: WebCodecs' encoder and frames from a canvas */
const canExportFast = () => typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';

/* frames waiting in the encoder before the drawing waits for it */
const QUEUE_MAX = 8;
/* a key frame every 2 s */
const KEY_EVERY_S = 2;

export interface FastExport {
  readonly ext: 'mp4' | 'webm';
  readonly mime: string;
  /* the codec it encodes with, for the record */
  readonly codec: string;
  /* the video's canvas size */
  readonly w: number;
  readonly h: number;
  /* frame k of the export, from the viewer's canvas just drawn */
  frame(src: HTMLCanvasElement, o: Overlay, k: number): void;
  /* frames still being encoded */
  readonly backlog: number;
  /* resolves once the encoder holds at most `max` frames */
  drain(max?: number): Promise<void>;
  /* the file */
  finish(): Promise<Blob>;
  cancel(): void;
}

/* Sets up the encoder for a canvas this size at `fps`, or null when this browser can't (the caller records in real time). */
export async function fastExport(srcW: number, srcH: number, fps: number): Promise<FastExport | null> {
  if (!canExportFast()) return null;
  const { w, h } = videoSize(srcW, srcH);
  /* flat colors encode small: about 5 Mbps at 1080p60, as the real-time recorder */
  const bitrate = Math.round(Math.max(1.5e6, Math.min(6e6, w * h * fps * 0.04)));
  const base = { width: w, height: h, bitrate, framerate: fps, latencyMode: 'quality' as const };
  let pick: { config: VideoEncoderConfig; ext: 'mp4' | 'webm'; webm?: 'V_VP9' | 'V_VP8' } | null = null;
  for (const codec of H264) {
    const config: VideoEncoderConfig = { ...base, codec, avc: { format: 'avc' } };
    if (await VideoEncoder.isConfigSupported(config).then((r) => r.supported, () => false)) {
      pick = { config, ext: 'mp4' };
      break;
    }
  }
  if (!pick) {
    for (const [codec, webm] of VPX) {
      const config: VideoEncoderConfig = { ...base, codec };
      if (await VideoEncoder.isConfigSupported(config).then((r) => r.supported, () => false)) {
        pick = { config, ext: 'webm', webm };
        break;
      }
    }
  }
  if (!pick) return null;
  const chosen = pick;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d', { alpha: false });
  if (!g) return null;
  const chunks: MuxChunk[] = [];
  let description: Uint8Array | null = null;
  let failed: Error | null = null;
  const waiters: (() => void)[] = [];
  const wake = () => waiters.splice(0).forEach((f) => f());
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ data, ts: chunk.timestamp, dur: chunk.duration ?? Math.round(1e6 / fps), key: chunk.type === 'key' });
      const d = meta?.decoderConfig?.description;
      if (d && !description) description = d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array((d as ArrayBufferView).buffer.slice((d as ArrayBufferView).byteOffset, (d as ArrayBufferView).byteOffset + (d as ArrayBufferView).byteLength));
    },
    error: (e) => {
      failed = e instanceof Error ? e : new Error(String(e));
      wake();
    },
  });
  encoder.addEventListener('dequeue', wake);
  try {
    encoder.configure(chosen.config);
  } catch {
    return null;
  }
  const step = Math.round(1e6 / fps);
  const keyEvery = Math.max(1, Math.round(fps * KEY_EVERY_S));
  return {
    ext: chosen.ext,
    mime: chosen.ext === 'mp4' ? 'video/mp4' : 'video/webm',
    codec: chosen.config.codec,
    w,
    h,
    frame(src, o, k) {
      if (failed) throw failed;
      g.drawImage(src, 0, 0, w, h);
      drawOverlay(g, w, h, o);
      const vf = new VideoFrame(canvas, { timestamp: k * step, duration: step });
      try {
        encoder.encode(vf, { keyFrame: k % keyEvery === 0 });
      } finally {
        vf.close();
      }
    },
    get backlog() {
      return encoder.encodeQueueSize;
    },
    async drain(max = QUEUE_MAX) {
      while (!failed && encoder.state === 'configured' && encoder.encodeQueueSize > max) await new Promise<void>((r) => waiters.push(r));
      if (failed) throw failed;
    },
    async finish() {
      if (failed) throw failed;
      await encoder.flush();
      encoder.close();
      if (failed) throw failed;
      if (!chunks.length) throw new Error('empty');
      chunks.sort((a, b) => a.ts - b.ts);
      if (chosen.ext === 'mp4') {
        if (!description) throw new Error('no avcC');
        return new Blob([muxMp4(chunks, description, w, h) as BlobPart], { type: 'video/mp4' });
      }
      return new Blob([muxWebm(chunks, chosen.webm!, w, h) as BlobPart], { type: 'video/webm' });
    },
    cancel() {
      try {
        if (encoder.state !== 'closed') encoder.close();
      } catch {
        /* closed already */
      }
      wake();
    },
  };
}

