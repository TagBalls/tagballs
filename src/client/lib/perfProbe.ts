import { softwareCanvas } from '../game/backdropCull';
import { keepSignedIn, readKept } from './visitorKeep';

const KEY = 'tb:perfProbe';
/* bump when the renderer's cost changes enough that old results mislead */
const PROBE_V = 4;
/* frames timed, and the most probe work in all (ms) */
const FRAMES = 9, MOST_MS = 400;
const HIGH_MS = 5, MID_MS = 12;

/* (`spent`: the probe's own main-thread ms in all, its setup and frames; `took`: first slice to result, idle gaps included) */
interface ProbeResult { v: number; ms: number; draw: number; cpu: number; took: number; spent?: number; px: number; at: number; pick: 'high' | 'mid' | 'low' }

/* the script side: a frame's worth of the kind of work the game's page does besides the canvas calls (balls' and pieces'
   math, a few small strings), CPU_N items; about 1 ms on a fast Mac (M3 Max, 1x, measured 0.3 at 6000), so with the drawing part the sum
   stands for a busy frame's main-thread work at High */
const CPU_N = 18000;
type P = { x: number; y: number; vx: number; vy: number; k: string };
function cpuFrame(ps: P[], t: number): number {
  let acc = 0;
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    p.vx += Math.sin(t + i * 0.37) * 0.01;
    p.vy += Math.cos(t * 1.3 + i) * 0.01;
    p.x += p.vx;
    p.y += p.vy;
    acc += Math.hypot(p.x, p.y) + Math.atan2(p.vy, p.vx);
    if ((i & 63) === 0) p.k = `${i}:${(p.x * 40) | 0},${(p.y * 40) | 0}`;
  }
  return acc;
}

/* this page's result: measured here, or stored (a signed-out visitor's old key, cleared on load, still counts for this
   page: visitorKeep.ts readKept) */
let memo: ProbeResult | null = null;
export function probeResult(): ProbeResult | null {
  if (memo) return memo;
  try {
    const r = JSON.parse(readKept(KEY) ?? 'null') as ProbeResult | null;
    return r && r.v === PROBE_V && typeof r.ms === 'number' ? r : null;
  } catch {
    return null;
  }
}
const probePick = (ms: number): ProbeResult['pick'] => (ms < HIGH_MS ? 'high' : ms < MID_MS ? 'mid' : 'low');

type Idle = (cb: (d: { timeRemaining(): number; didTimeout: boolean }) => void, o?: { timeout: number }) => number;
let started = false;
/* (App.tsx) after the page's load, on pages that aren't a game; `busy()` says a game is on now (the probe then waits) */
export function scheduleProbe(busy: () => boolean) {
  if (started || typeof window === 'undefined' || probeResult()) return;
  started = true;
  const idle: Idle = (window as unknown as { requestIdleCallback?: Idle }).requestIdleCallback ?? ((cb) => window.setTimeout(() => cb({ timeRemaining: () => 10, didTimeout: false }), 200));
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  /* the game canvas at High: the window's box at 16:10 (game/fairView.ts), the screen's pixels */
  const cw = Math.min(window.innerWidth, (window.innerHeight * 16) / 10), ch = (cw * 10) / 16;
  const W = Math.max(320, Math.round(cw * dpr)), H = Math.max(200, Math.round(ch * dpr));
  let c: HTMLCanvasElement | null = null, g: CanvasRenderingContext2D | null = null, map: HTMLCanvasElement | null = null, name: HTMLCanvasElement | null = null;
  const times: number[] = [], cpus: number[] = [];
  const ps: P[] = Array.from({ length: CPU_N }, (_, i) => ({ x: i % 97, y: i % 61, vx: 0, vy: 0, k: '' }));
  let sink = 0;
  const soft = softwareCanvas();
  let spent = 0, n = 0;
  const frame = () => {
    const t0 = performance.now();
    if (!c) {
      c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      g = c.getContext('2d', { alpha: false });
      /* the map's picture: tiles with an edge each, at 40 px (made once, not timed as a frame) */
      map = document.createElement('canvas');
      map.width = Math.min(4096, W + 400);
      map.height = Math.min(4096, H + 400);
      const m = map.getContext('2d')!;
      for (let y = 0; y < map.height; y += 40) for (let x = 0; x < map.width; x += 40) {
        m.fillStyle = (x / 40 + y / 40) % 7 ? '#2a3140' : '#4b5568';
        m.fillRect(x, y, 40, 40);
        m.strokeStyle = 'rgba(0,0,0,.3)';
        m.strokeRect(x + 0.5, y + 0.5, 39, 39);
      }
      name = document.createElement('canvas');
      name.width = 90;
      name.height = 24;
      const nm = name.getContext('2d')!;
      nm.font = 'bold 16px sans-serif';
      nm.fillStyle = '#fff';
      nm.fillText('Player', 4, 18);
      spent += performance.now() - t0;
      return;
    }
    const x = g!, k = n++ * 7;
    const bg = x.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#101828');
    bg.addColorStop(1, '#1d2b45');
    x.fillStyle = bg;
    x.fillRect(0, 0, W, H);
    x.drawImage(map!, -(k % 40), -(k % 40), map!.width, map!.height);
    const R = 19 * dpr;
    for (let i = 0; i < 16; i++) {
      const bx = ((i * 137 + k) % (W - 2 * R)) + R, by = ((i * 89 + k) % (H - 2 * R)) + R;
      const rg = x.createRadialGradient(bx - R / 3, by - R / 3, R / 5, bx, by, R);
      rg.addColorStop(0, i % 2 ? '#ff9a9a' : '#9ab8ff');
      rg.addColorStop(1, i % 2 ? '#c0282d' : '#2346c0');
      x.fillStyle = rg;
      x.beginPath();
      x.arc(bx, by, R, 0, Math.PI * 2);
      x.fill();
      x.lineWidth = 2 * dpr;
      x.strokeStyle = 'rgba(0,0,0,.5)';
      x.stroke();
      x.drawImage(name!, bx - 45, by - R - 26);
    }
    x.fillStyle = 'rgba(255,255,255,.6)';
    for (let i = 0; i < 120; i++) x.fillRect((i * 97 + k * 3) % W, (i * 53 + k) % H, 3 * dpr, 3 * dpr);
    /* (a canvas drawn in software: one pixel read back, so the frame is rasterised now, not left queued. With a GPU the
       read back waits a round trip to the GPU process every time, a latency the game never pays, so only the drawing's
       own time counts there; a GPU too slow for the work still shows, as the queue fills and drawing waits) */
    if (soft) x.getImageData(0, 0, 1, 1);
    const t1 = performance.now();
    sink += cpuFrame(ps, n);
    const t2 = performance.now();
    spent += t2 - t0;
    times.push(t1 - t0);
    cpus.push(t2 - t1);
  };
  const done = (t0: number) => {
    const med = (v: number[]) => { const s = v.slice(1).sort((a, b) => a - b); return s.length ? s[s.length >> 1] : MOST_MS; };
    const draw = med(times), cpu = med(cpus), ms = draw + cpu + (sink === 1e-9 ? 1 : 0);
    const r2 = (x: number) => Math.round(x * 100) / 100;
    const r: ProbeResult = { v: PROBE_V, ms: r2(ms), draw: r2(draw), cpu: r2(cpu), took: Math.round(performance.now() - t0), spent: r2(spent), px: W * H, at: Date.now(), pick: probePick(ms) };
    memo = r;
    /* (scripts/bench/probe-check.mjs reads it here: a signed-out page doesn't store it) */
    (window as { __tbProbe?: ProbeResult }).__tbProbe = r;
    keepSignedIn(KEY, JSON.stringify(r));
    if (c) c.width = c.height = 0;
    if (map) map.width = map.height = 0;
    c = map = name = null;
  };
  const t0 = performance.now();
  const step = (d: { timeRemaining(): number; didTimeout: boolean }) => {
    if (busy() || d.timeRemaining() < 8) return void idle(step, { timeout: 2000 });
    frame();
    if (times.length >= FRAMES || spent >= MOST_MS) return done(t0);
    idle(step, { timeout: 2000 });
  };
  idle(step, { timeout: 3000 });
}
