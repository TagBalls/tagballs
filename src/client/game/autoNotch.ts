/* Auto quality, round 2 (shared/clientPerfLive.ts AUTO2): the ladder of small steps the controller in pages/Play.tsx walks,
   what each notch turns off, the line the corner readout and the Esc Quick tab show, and the notch remembered per device. */
import { HudStore } from './useClient';
import { AUTO_3D_ORDER, AUTO_CALM, AUTO_FAST_MS, AUTO_FLOOR, AUTO_HZ_FLOOR, AUTO_SKIP_NOOP, AUTO_SOFT, FLOOR_AHEAD, SOFT_DPR1 } from '../../shared/clientPerfLive';

/* each step: its flag and the words for it; the size steps come last */
const AUTO_LADDER = [
  ['pixels', '1x pixels'], ['size85', '85% size'], ['nofx', 'no canvas filters'], ['pagefx', 'no page effects'],
  ['splats', 'simple splats'], ['particles', 'fewer particles'], ['flairs', 'still flairs'],
  /* (perf19: the standing flags from baked pictures of their cloth's wave, render.ts FLAG_SPRITES; next to still flairs,
     the other "moves in steps" trim, so never an early step; before light netcode, which stays AUTO3's last; the
     saved-notch shift is under stepped pieces) */
  ['flags', 'baked flags'],
  ['pieces', 'stepped pieces'],
  ['banners', 'calm banners'],
  ['glows', 'no tile glow'], ['shadows', 'no shadows'], ['labels', 'plain names'], ['backdrop', 'plain backdrop'], ['detail', 'low detail'],
  ['size75', '75% size'], ['size70', '70% size'],
  /* (perf18, last so AUTO2's notches keep their places: AUTO3 tries it first where the page is drawn in software) */
  ['blur', 'no page blur'],
  /* (fps-floor: the 50 fps floor's own steps, shared/clientPerfLive.ts FPS_FLOOR; never in Auto's orders: the floor keeper
     takes them, edge fade off early in its order and the 60% size as the safe level's last step) */
  ['edges', 'no edge fade'], ['size60', '60% size'], ['size50', '50% size'],
  /* (netauto: the Light netcode for a computer that can't keep up with prediction; AUTO3's last step only, never a notch
     of AUTO2's: shared/clientPerfLive.ts AUTO_LIGHT) */
  ['light', 'light netcode'],
] as const;
/* AUTO2's notches: every step but the last (light) */
export const AUTO_MAX = AUTO_LADDER.length - 1;

interface AutoFlags {
  pixels: boolean; nofx: boolean; pagefx: boolean; splats: boolean; particles: boolean; flairs: boolean; banners: boolean;
  glows: boolean; shadows: boolean; labels: boolean; backdrop: boolean; detail: boolean; scale: number;
  /* (perf18) the page's backdrop blur off (body.blur-off): the HUD over the canvas was blurred again every frame */
  blur?: boolean;
  /* (netauto) the Light netcode while the netcode setting is Automatic (game/client.ts setAutoLight) */
  light?: boolean;
  /* (perf19) the standing flags from baked pictures (render.ts FLAG_SPRITES, renderer.auto.flags) */
  flags?: boolean;
  /* (recharge-smooth) map pieces' refills and cycles in steps, from pictures (render.ts stepped, renderer.auto.pieces) */
  pieces?: boolean;
  /* (fps-floor) the edge fade off (render.ts ef.frame, renderer.auto.edges): the floor keeper's step */
  edges?: boolean;
}
/* the flags for a notch: the first `notch` steps of the ladder are on */
export function autoFlags(notch: number): AutoFlags {
  const on = (i: number) => notch > i;
  return {
    pixels: on(0), scale: on(16) ? 0.7 : on(15) ? 0.75 : on(1) ? 0.85 : 1, nofx: on(2), pagefx: on(3),
    splats: on(4), particles: on(5), flairs: on(6), flags: on(7), pieces: on(8), banners: on(9), glows: on(10), shadows: on(11), labels: on(12), backdrop: on(13), detail: on(14),
    blur: on(17),
  };
}
/* (shared/clientPerfLive.ts AUTO_SKIP_NOOP) a step that changes nothing on this screen: 1x pixels where the screen is 1x
   already (most Chromebooks at 1366 x 768). Measured, it gains nothing, so the controller undid it and held there for
   good, and the steps after it were never tried. */
function autoNoop(i: number): boolean {
  return AUTO_LADDER[i]?.[0] === 'pixels' && typeof window !== 'undefined' && (window.devicePixelRatio || 1) <= 1;
}
/* the next notch down (dir 1) or up (-1) from n, past the steps that do nothing here */
export function autoStep(n: number, dir: 1 | -1): number {
  let m = Math.max(0, Math.min(AUTO_MAX, n + dir));
  /* (down: the step just turned on is m - 1; up: the one just turned off is m) */
  while (AUTO_SKIP_NOOP && (dir > 0 ? m < AUTO_MAX && autoNoop(m - 1) : m > 0 && autoNoop(m))) m += dir;
  return m;
}
/* one line: "Auto 3: 1x pixels, 85% size, no canvas filters"; the size shown once, as it is now */
export function autoLine(notch: number): string {
  if (!notch) return '';
  const f = autoFlags(notch);
  const parts: string[] = AUTO_LADDER.slice(0, notch).filter((x) => !x[0].startsWith('size')).map((x) => x[1]);
  if (f.scale < 1) parts.splice(parts.indexOf('1x pixels') + 1, 0, `${Math.round(f.scale * 100)}% size`);
  return `Auto ${notch}: ${parts.join(', ')}`;
}
/* the slow drawing features off at the 'no canvas filters' notch: shadowBlur and ctx.filter set on any 2D context do
   nothing (the page's own canvases, the minimap, the labels), as the userscript did; shadows and filters still drawn
   as solid where the game draws a plain fallback */
let fxInstalled = false, fxOff = false;
export function setCanvasFx(off: boolean) {
  fxOff = off;
  if (fxInstalled || typeof CanvasRenderingContext2D === 'undefined') return;
  fxInstalled = true;
  const proto = CanvasRenderingContext2D.prototype;
  for (const k of ['shadowBlur', 'filter'] as const) {
    const d = Object.getOwnPropertyDescriptor(proto, k);
    if (!d?.set || !d.get) continue;
    const set = d.set;
    Object.defineProperty(proto, k, { ...d, set(v: unknown) { if (fxOff && (k === 'shadowBlur' ? (v as number) > 0 : !!v && v !== 'none')) return; set.call(this, v); } });
  }
}
/* what the readout and the Quick tab show now */
export const autoNotch = new HudStore<string>('');
/* (shared/rustSimLive.ts RP_FOLLOW) this map is drawn from the server's updates, not predicted (game/client.ts
   `following`, set by pages/Play.tsx): the corner badge says Light whatever the pick, and why on hover */
export const followNote = new HudStore<string>('');
export function autoPlain(line: string): string {
  if (!line) return '';
  const parts = line.replace(/^Auto:? (?:stepped down )?\d+:? ?/, '');
  return parts ? `Picture lowered to keep it smooth: ${parts}` : 'Picture lowered to keep it smooth';
}
const LOW_AT = 8;
export function autoLevel(line: string): 'High' | 'Medium' | 'Low' {
  const parts = line.replace(/^Auto:? (?:stepped down )?\d+:? ?/, '').split(', ').filter((p) => p && p !== STEP_NAME.light);
  if (!line || !parts.length) return 'High';
  return parts.includes(STEP_NAME.detail) || parts.length >= LOW_AT ? 'Low' : 'Medium';
}
/* a quiet note under the corner for about 3 s when Auto takes a step (pages/Play.tsx AutoNote), then gone */
export const autoNote = new HudStore<string>('');
let noteTimer: ReturnType<typeof setTimeout> | undefined;
export function noteAutoStep(down: boolean, full: boolean) {
  autoNote.set(full ? 'Picture back to full' : down ? 'Picture lowered to keep it smooth' : 'Picture raised a step');
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => autoNote.set(''), 3000);
}

/* the notch Auto settled on, per device (the screen and the cores tell devices apart on one account) */
const KEY = 'tb:auto2';
const deviceKey = () => (typeof navigator === 'undefined' ? '' : `${screen.width}x${screen.height}@${window.devicePixelRatio || 1}|${navigator.hardwareConcurrency ?? 0}`);
export function savedNotch(): number {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { notch?: number; key?: string } | null;
    return v && v.key === deviceKey() && Number.isFinite(v.notch) ? Math.max(0, Math.min(AUTO_MAX, (v.notch as number) | 0)) : 0;
  } catch {
    return 0;
  }
}
export function saveNotch(n: number) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ notch: n, key: deviceKey(), at: Date.now(), down: n > 0 ? Date.now() : downOf(KEY) }));
  } catch {
    /* storage off */
  }
}
/* when Auto last stepped below the full picture on this device (0: never); lib/hostScore.ts reads it */
const downOf = (k: string): number => {
  try {
    const v = JSON.parse(localStorage.getItem(k) ?? 'null') as { down?: number; key?: string } | null;
    return v && v.key === deviceKey() && Number.isFinite(v.down) ? (v.down as number) : 0;
  } catch {
    return 0;
  }
};
export const autoDownAt = () => Math.max(downOf(KEY), downOf(KEY3));

/* ---------- Auto by measured gain (shared/clientPerfLive.ts AUTO3) ----------
   The steps are a set, not a ladder's first n: the controller (pages/Play.tsx auto3Tick) turns on the step expected to
   help most here, measures what it bought, keeps it or puts it back, and remembers per device what each step gained,
   so a step that bought nothing on this machine is passed over next time and the ones that helped come first. It
   steps down on a frame-time p95 under 58 fps (as AUTO2) or on stutter: more than MISS_LINE frames a minute over 1.5x
   the display interval (the median frame interval), counted over the last 15 s. */
export type AutoStep = (typeof AUTO_LADDER)[number][0];
const STEP_NAME = Object.fromEntries(AUTO_LADDER) as Record<AutoStep, string>;
export const MISS_LINE = 20;
/* A window's frames judged (pages/Play.tsx window3): `v` the frame intervals counted, `spanMs` the time they cover. p95:
   the 95th percentile interval; miss: frames over 1.5x the display interval (the median interval; AUTO_HZ_FLOOR: never
   under 60 fps' 16.7 ms, so a 240 Hz screen's 8 to 17 ms frames are not misses), as a minute's worth; slow: the share
   over AUTO_FAST_MS. `floorMs`: the least interval a miss is judged against (0: the median alone, the old rule). */
const HZ_FLOOR_MS = 1000 / 60;
/* (AUTO_HZ_FLOOR) a screen faster than 60 Hz: frames under this (median) are more than a 60 Hz screen can show */
const HZ_FAST_MS = 15;
/* `fast`: the screen is faster than 60 Hz (default: the median is under HZ_FAST_MS). Then, with this computer at 60 a
   second or better at the median, a frame is judged as on a 60 Hz screen: missed, slow, and over the p95 line only past
   1.5x the floor (25 ms, a missed frame at 60 Hz). A 240 Hz screen's 20.8 ms frame (5 refreshes) was slow (over 20 ms)
   and over the p95 line (17.2 ms), on a computer a 60 Hz screen shows at a steady 60. On a 60 Hz screen the median is
   16.7 ms or more, so `fast` is false and every line is the old one. */
interface FrameJudge { p95: number; miss: number; n: number; slow: number; line?: number }
export function judgeFrames(v: readonly number[], spanMs: number, floorMs = AUTO_HZ_FLOOR ? HZ_FLOOR_MS : 0, fast?: boolean): FrameJudge {
  const s = v.slice().sort((x, y) => x - y);
  const med = s[s.length >> 1], p95 = s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
  const hi = floorMs > 0 && med <= floorMs * 1.02 && (fast ?? med < HZ_FAST_MS);
  const ref = Math.max(med, floorMs) * 1.5;
  const slowMs = hi ? Math.max(AUTO_FAST_MS, floorMs * 1.5) : AUTO_FAST_MS;
  let miss = 0, slow = 0;
  for (const x of v) {
    if (x > ref) miss++;
    if (x > slowMs) slow++;
  }
  return { p95, miss: (miss * 60000) / Math.max(1000, spanMs), n: v.length, slow: slow / v.length, ...(hi ? { line: floorMs * 1.5 } : {}) };
}
/* a window over the line: p95 under 58 fps (or past `line`, a fast screen's), or the missed frames over MISS_LINE
   (pages/Play.tsx bad3) */
export const badFrames = (w: { p95: number; miss: number; line?: number } | null) => !!w && (w.p95 > (w.line ?? 1000 / 58) || w.miss > MISS_LINE);
/* a step bought something: 1 ms off the frame-time p95, or the missed frames down by 40% from over the line */
const GAIN_MS = 1;
const GAIN_MISS = 0.4;
/* a step that bought nothing is tried again after a day (the game or the browser may have changed) */
const FLAT_RETRY_MS = 24 * 3600 * 1000;
export const AUTO3_ORDER: Record<'hi' | 'gpu' | 'soft', readonly AutoStep[]> = {
  hi: ['pagefx', 'pixels', 'size85', 'backdrop', 'particles', 'shadows', 'size75', 'splats', 'flairs', 'flags', 'pieces', 'glows', 'banners', 'nofx', 'detail', 'labels', 'size70'],
  gpu: ['pagefx', 'size85', 'backdrop', 'particles', 'shadows', 'size75', 'splats', 'flairs', 'flags', 'pieces', 'glows', 'banners', 'nofx', 'detail', 'labels', 'size70'],
  soft: AUTO_SOFT
    ? ['backdrop', 'blur', 'pagefx', 'nofx', 'shadows', 'glows', 'particles', 'splats', 'flairs', 'flags', 'pieces', 'banners', 'labels', 'detail', 'size85', 'size75', 'size70']
    : ['blur', 'size85', 'backdrop', 'pagefx', 'size75', 'shadows', 'glows', 'particles', 'splats', 'flairs', 'flags', 'pieces', 'banners', 'nofx', 'labels', 'detail', 'size70'],
};
/* (AUTO_SOFT) the steps a game starts with on a canvas drawn in software, before anything is measured: the plain backdrop
   (unless this device measured it as no gain), and the next one too on a slow device (SLOW_START's rule) */
export function softStart(memo: Auto3Memo, slow: boolean): AutoStep[] {
  if (!AUTO_SOFT) return [];
  const g = memo.gains.backdrop;
  if (g && !g.ok && Date.now() - g.at < FLAT_RETRY_MS) return [];
  return AUTO3_ORDER.soft.slice(0, slow ? 2 : 1);
}
export function autoClass(soft: boolean): 'hi' | 'gpu' | 'soft' {
  /* (SOFT_DPR1: a software canvas is already at 1x pixels on a 2x screen, so it takes the software order) */
  if (typeof window !== 'undefined' && (window.devicePixelRatio || 1) >= 2 && !(soft && SOFT_DPR1)) return 'hi';
  return soft ? 'soft' : 'gpu';
}
/* the steps a slow computer is drawn with, at Low quality (pages/Play.tsx), while a crowd is
   in view (render.ts crowd): every drawing step of its class's order but the size and pixel steps (the canvas keeps its
   size: no jump) and the netcode, as the drawing probe's Low pick (PROBE_START); the corner's mark reads Auto (Low) */
export function crowdSteps(order: readonly AutoStep[]): AutoStep[] {
  return order.filter((k) => !k.startsWith('size') && k !== 'pixels' && k !== 'light');
}
/* the steps drawn: a device's own and, while a crowd lasts, the crowd's after them (each once) */
export function withCrowd(on: readonly AutoStep[], crowd: readonly AutoStep[]): AutoStep[] {
  return crowd.length ? [...on, ...crowd.filter((k) => !on.includes(k))] : [...on];
}
/* the flags for a set of steps (the smallest size step on wins) */
export function stepFlags(on: readonly AutoStep[]): AutoFlags {
  const has = (k: AutoStep) => on.includes(k);
  return {
    pixels: has('pixels'), scale: has('size50') ? 0.5 : has('size60') ? 0.6 : has('size70') ? 0.7 : has('size75') ? 0.75 : has('size85') ? 0.85 : 1, nofx: has('nofx'), pagefx: has('pagefx'),
    splats: has('splats'), particles: has('particles'), flairs: has('flairs'), banners: has('banners'), glows: has('glows'), shadows: has('shadows'),
    labels: has('labels'), backdrop: has('backdrop'), detail: has('detail'), blur: has('blur') || has('pagefx'), flags: has('flags'), pieces: has('pieces'),
    light: has('light'), edges: has('edges'),
  };
}
/* "Auto 3: no page effects, fewer particles, 85% size" (AUTO_CALM: "Auto: stepped down 3: ..."): in the ladder's
   order, the size once, as it is now. '' at full (the Quick page then says "Auto: full") */
export function stepsLine(on: readonly AutoStep[]): string {
  if (!on.length) return '';
  const f = stepFlags(on);
  const parts: string[] = AUTO_LADDER.filter(([k]) => on.includes(k) && !k.startsWith('size') && k !== 'light').map(([, w]) => w);
  if (f.scale < 1) parts.push(`${Math.round(f.scale * 100)}% size`);
  /* (the netcode last: "Auto: stepped down 16: ..., light netcode") */
  if (f.light) parts.push(STEP_NAME.light);
  return AUTO_CALM ? `Auto: stepped down ${on.length}: ${parts.join(', ')}` : `Auto ${on.length}: ${parts.join(', ')}`;
}

/* ---------- calm judging (shared/clientPerfLive.ts AUTO_CALM) ----------
   One-off moments are not what a computer is like: a capture's celebration, a bomb, a respawn, the first seconds after a
   map or the page appears (and the end banner: Auto doesn't run while the game is over). Their frames are left out of
   both counts (pages/Play.tsx auto3Tick), and a step is only ever applied at a calm moment. */
const ONE_OFF_MS: Record<string, number> = { cap: 3500, bomb: 1500, blast: 1500, spawn: 1200 };
/* the events that mean play is going on (a step waits 2 s past the last one) */
const PLAY_EVENTS = new Set(['pop', 'grab', 'cap', 'ret', 'bomb', 'blast', 'spawn', 'kick']);
export const autoCalm = { quiet: [] as number[], lastPlay: -1e9, mySpawnAt: -1e9, myPopAt: -1e9 };
/* a time left out of the counts, [now, now + ms) */
export function autoQuiet(ms: number, now = performance.now()) {
  const q = autoCalm.quiet;
  /* (kept for the 31 s the counts look back) */
  while (q.length && q[1] < now - 32000) q.splice(0, 2);
  q.push(now, now + ms);
}
/* a game event, as the page shows it */
export function autoEvent(k: string, mine: boolean, now = performance.now()) {
  const d = ONE_OFF_MS[k];
  if (d) autoQuiet(d, now);
  if (PLAY_EVENTS.has(k)) autoCalm.lastPlay = now;
  if (mine && k === 'spawn') autoCalm.mySpawnAt = now;
  if (mine && k === 'pop') autoCalm.myPopAt = now;
}
export function inQuiet(t: number): boolean {
  const q = autoCalm.quiet;
  for (let i = 0; i < q.length; i += 2) if (t >= q[i] && t < q[i + 1]) return true;
  return false;
}
/* what each step bought when last tried on this device (ms off the p95, the missed frames a minute before and after) */
interface StepGain { ms: number; missB: number; missA: number; ok: boolean; at: number }
interface Auto3Memo { on: AutoStep[]; gains: Partial<Record<AutoStep, StepGain>> }
const KEY3 = 'tb:auto3';
export function loadAuto3(): Auto3Memo {
  try {
    const v = JSON.parse(localStorage.getItem(KEY3) ?? 'null') as (Auto3Memo & { key?: string }) | null;
    if (v && v.key === deviceKey() && Array.isArray(v.on)) return { on: v.on.filter((k) => k in STEP_NAME), gains: v.gains ?? {} };
  } catch {
    /* storage off or bad: start fresh */
  }
  return { on: [], gains: {} };
}
export function saveAuto3(m: Auto3Memo) {
  try {
    localStorage.setItem(KEY3, JSON.stringify({ ...m, key: deviceKey(), at: Date.now(), down: m.on.length ? Date.now() : downOf(KEY3) }));
  } catch {
    /* storage off */
  }
}
/* the next step to try: steps that helped here before (most first), then untried ones in the class's order, and the
   ones that bought nothing last (only once nothing else is left, and a day after they were tried); a size step only after the one above it; 1x pixels
   never on a 1x screen (it changes nothing there). null: nothing left to try */
/* (netauto) light: the Light netcode may be tried (the netcode setting is Automatic and prediction is what can't keep
   up: pages/Play.tsx predHeavy). It's never in an order: it comes only once no drawing step is left to try, and like
   any step that bought nothing it waits a day before another try. early (netauto2): a slow device whose prediction is
   far over the line (pages/Play.tsx lightEarly) takes it first, before the drawing steps left. */
/* (AUTO_FLOOR) the player's userscript that fixed a slow laptop, as steps: first in every order, kept while the game is
   still slow, never barred for a day by a measurement */
const AUTO_FLOOR_STEPS: readonly AutoStep[] = ['pixels', 'size85', 'nofx', 'pagefx'];
export const isFloorStep = (k: AutoStep) => AUTO_FLOOR && AUTO_FLOOR_STEPS.includes(k);
/* (AUTO_3D_ORDER, render-3d-lag) the steps that make a 3D view cheaper, tried first while one draws (pages/Play.tsx): 1x
   pixels (view3d.ts resize: 1x device pixels; never on a 1x screen), 85% size, no shadows (the 3D view at Medium: no
   shadow map, a smaller floor picture), 75% size, low detail (the 3D view at Low), 70% size. Measured on a 5K screen at
   High: the scene's graphics work is mostly per pixel; Auto's other steps (backdrop, particles,
   splats, flairs, flags, pieces, glows, banners) are the 2D canvas's and change little or nothing in 3D */
const AUTO3_FIRST_3D: readonly AutoStep[] = ['pixels', 'size85', 'shadows', 'size75', 'detail', 'size70'];
export function nextStep(on: readonly AutoStep[], memo: Auto3Memo, order: readonly AutoStep[], light = false, early = false, view3d = false): AutoStep | null {
  const gl = memo.gains.light;
  const lightAgain = !gl || gl.ok || Date.now() - gl.at > FLAT_RETRY_MS;
  if (light && early && !on.includes('light') && lightAgain) return 'light';
  const oneX = typeof window === 'undefined' || (window.devicePixelRatio || 1) < 2;
  const ok = (k: AutoStep) => !on.includes(k) && !(k === 'pixels' && oneX) && (k !== 'size75' || on.includes('size85')) && (k !== 'size70' || on.includes('size75')) && (k !== 'size60' || on.includes('size70')) && (k !== 'size50' || on.includes('size60'));
  const cand = order.filter(ok);
  /* (AUTO_3D_ORDER) a 3D view: its own steps first, but one measured here as no help within a day */
  if (AUTO_3D_ORDER && view3d) {
    const g3 = (k: AutoStep) => memo.gains[k];
    const first = AUTO3_FIRST_3D.find((k) => ok(k) && !(g3(k) && !g3(k)!.ok && Date.now() - g3(k)!.at < FLAT_RETRY_MS));
    if (first) return first;
  }
  /* (AUTO_FLOOR: the userscript's steps first, in its order, whatever was measured before) */
  /* (AUTO_SOFT: not on a canvas drawn in software, where 85% size costs more than it saves: its order as measured) */
  if (AUTO_FLOOR && !(AUTO_SOFT && order === AUTO3_ORDER.soft)) {
    const floor = AUTO_FLOOR_STEPS.find((k) => ok(k) && (k !== 'pixels' || order.includes('pixels')));
    if (floor) return floor;
  }
  const g = (k: AutoStep) => memo.gains[k];
  const helped = cand.filter((k) => g(k)?.ok).sort((a, b) => g(b)!.ms - g(a)!.ms);
  const fresh = cand.filter((k) => !g(k));
  const flat = cand.filter((k) => g(k) && !g(k)!.ok && Date.now() - g(k)!.at > FLAT_RETRY_MS).sort((a, b) => g(a)!.at - g(b)!.at);
  const pick = helped[0] ?? fresh[0] ?? flat[0] ?? null;
  if (pick || !light || on.includes('light')) return pick;
  return lightAgain ? 'light' : null;
}
/* whether a step's measurement says it bought something */
export function stepHelped(msGain: number, missB: number, missA: number): boolean {
  return msGain >= GAIN_MS || (missB > MISS_LINE && missA <= missB * (1 - GAIN_MISS));
}
/* A new visit's steps (AUTO_CALM): one step up from where the last visit ended. Light that helped here (its gain kept
   ok) stays on (netauto2, shared/clientPerfLive.ts AUTO_LIGHT): the step up comes off the drawing steps, and Light is
   last, so recovery (60 s smooth) still takes it off first. `auto`: the netcode setting is Automatic. */
export function visitSteps(memo: Auto3Memo, auto: boolean): AutoStep[] {
  if (!memo.on.length) return [];
  if (!(auto && memo.on.includes('light') && memo.gains.light?.ok)) return memo.on.slice(0, -1).filter((k) => auto || k !== 'light');
  return [...memo.on.filter((k) => k !== 'light').slice(0, -1), 'light'];
}

/* "Auto: try full quality now" (ui/qualityBadge.tsx): a bump here puts Auto back to no steps at once (pages/Play.tsx);
   it steps down again only if the game is slow */
export const autoFullAsk = new HudStore<number>(0);

const FLOOR_FPS = 50;
const FLOOR_UP_FPS = 58;
export const FLOOR_UP_MS = 20000;
export const FLOOR_AUTO_GRACE_MS = 6000;
export const FLOOR_UP_MAX_MS = 300000;
export function floorOrder(cls: 'hi' | 'gpu' | 'soft'): AutoStep[] {
  const base = AUTO3_ORDER[cls].filter((k) => k !== 'light' && (k !== 'pixels' || cls === 'hi'));
  return [...base.slice(0, 1), 'edges', ...base.slice(1), 'size60', 'size50'];
}
/* steps to take at once: far under the floor takes more (a slow computer reaches its level in seconds, not minutes) */
export const floorTake = (fps: number) => (fps < 30 ? 3 : fps < 42 ? 2 : 1);
/* A window's frame rate: `v` the frame intervals (ms). fps is frames over the time they cover; p5 and p95 the 5th and
   95th percentile intervals. */
interface FloorJudge { fps: number; p5: number; p95: number; n: number }
/* enough frames to judge a window: 20, or under 8 a second the frames of 1.5 s or more (at least 4): a game at 6 fps
   brings 15 frames in 2.5 s, and a count alone left the floor blind exactly where it is needed most (net-auto-e2e at
   CPU 16x: stuck at its start for minutes) */
export const floorEnough = (v: readonly number[]) => v.length >= 20 || (v.length >= 4 && v.reduce((a, x) => a + x, 0) >= 1500);
export function floorJudge(v: readonly number[]): FloorJudge {
  if (!v.length) return { fps: 0, p5: 0, p95: 0, n: 0 };
  let sum = 0;
  for (const x of v) sum += x;
  const s = v.slice().sort((x, y) => x - y);
  return { fps: (v.length * 1000) / Math.max(1, sum), p5: s[Math.floor((s.length - 1) * 0.05)], p95: s[Math.floor((s.length - 1) * 0.95)], n: v.length };
}
/* a 50 Hz screen keeping up: steady frames 19 to 21.5 ms apart (a 60 Hz screen's frames come at 16.7 or 33.3, never a
   steady 20); its floor is 97% of its own rate */
const hz50 = (j: FloorJudge) => j.p5 >= 19 && j.p5 <= 21.5 && j.p95 <= j.p5 * 1.15;
/* the floor for a window: 50 a second (48.5 on a 50 Hz screen keeping up), and the line for a step back up: 58 (a 50 Hz
   screen: its floor, with steady frames) */
export const floorFor = (j: FloorJudge) => (hz50(j) ? FLOOR_FPS * 0.97 : FLOOR_FPS);
export const floorUpFor = (j: FloorJudge) => (hz50(j) ? FLOOR_FPS * 0.97 : FLOOR_UP_FPS);
const FLOOR_AIM_FPS = 57;
const FLOOR_AIM_HOLD_MS = 6000;
export const FLOOR_AIM_AFTER_MS = 10000;
export const floorAimFor = (j: FloorJudge) => (hz50(j) ? floorFor(j) : FLOOR_AIM_FPS);
/* the aim's verdict for a window: under the aim, over the floor (the floor's own rule takes those), and either a step
   back up being tried or under it for the hold */
export const floorAimed = (j: FloorJudge, underSince: number, trying: boolean, now: number) =>
  j.fps >= floorFor(j) && j.fps < floorAimFor(j) && (trying || (underSince > 0 && now - underSince >= FLOOR_AIM_HOLD_MS));
const FLOOR_VER = 2;
const FLOOR_SOFT_START = 8;
/* a big room: this many players or more (spectators too: a spectator draws every ball); out again at FLOOR_BIG_OUT or
   fewer, held FLOOR_EV_HOLD_MS, so a room at the line cannot make it flap */
const FLOOR_BIG_LINE = 16;
const FLOOR_BIG_OUT = 12;
export const FLOOR_EV_HOLD_MS = 10000;
const FLOOR_BIG_SOFT = 16;
/* the known costs: a big room ('big') and the 3D view ('3d'); both at once is its own key */
export type FloorEvent = 'big' | '3d';
export const floorEvKey = (ev: readonly FloorEvent[]) => [...ev].sort().join('+');
const FLOOR_WARM_STEPS = 4;
export const FLOOR_WARM_MS = 8000;
export function floorWarm(order: readonly AutoStep[], soft: boolean, n0: number): number {
  if (!soft && n0 <= 0) return 0;
  const to = soft ? Math.max(n0 + FLOOR_WARM_STEPS, order.indexOf('size60') + 1) : n0 + FLOOR_WARM_STEPS;
  return Math.max(0, Math.min(order.length, to) - n0);
}
/* the steps a game starts with: the device's own record for the quality, else a software canvas's start, else none */
export function floorStart(soft: boolean, saved: number | null): number {
  if (saved !== null) return saved;
  return soft ? FLOOR_SOFT_START : 0;
}
/* the least steps while these known costs are on: the device's record for them, else a big room on a software canvas
   FLOOR_BIG_SOFT; with no record and no measured level (a GPU in a big room held 60 at CPU 6x, the 3D view not measured)
   none, and the floor's record from the first time decides the next */
export function floorEventSteps(ev: readonly FloorEvent[], soft: boolean, learned: Readonly<Record<string, number>>): number {
  if (!ev.length) return 0;
  const k = floorEvKey(ev);
  if (Number.isFinite(learned[k])) return Math.max(0, learned[k] | 0);
  return soft && ev.includes('big') ? FLOOR_BIG_SOFT : 0;
}
/* a big room's state with hysteresis: in at the line, out only after FLOOR_EV_HOLD_MS at or under FLOOR_BIG_OUT */
export function bigRoomNext(st: { on: boolean; lowSince: number }, players: number, now: number): { on: boolean; lowSince: number } {
  /* (the same state kept while it holds: no new object a frame) */
  if (players >= FLOOR_BIG_LINE) return st.on && !st.lowSince ? st : { on: true, lowSince: 0 };
  if (!st.on) return st;
  if (players > FLOOR_BIG_OUT) return st.lowSince ? { on: true, lowSince: 0 } : st;
  const since = st.lowSince || now;
  return now - since >= FLOOR_EV_HOLD_MS ? { on: false, lowSince: 0 } : { on: true, lowSince: since };
}
/* where the floor settled on this device, per quality picked (steps on), and per known cost (ev) */
const KEYF = 'tb:floor';
type FloorRec = { key?: string; v?: number; n?: Record<string, number>; ev?: Record<string, number> };
function readFloor(): FloorRec | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEYF) ?? 'null') as FloorRec | null;
    return v && v.key === deviceKey() && (!FLOOR_AHEAD || v.v === FLOOR_VER) ? v : null;
  } catch {
    return null;
  }
}
function writeFloor(f: (r: FloorRec) => void) {
  try {
    const r = readFloor() ?? {};
    const o: FloorRec = { n: { ...r.n }, ev: { ...r.ev } };
    f(o);
    localStorage.setItem(KEYF, JSON.stringify({ key: deviceKey(), v: FLOOR_VER, n: o.n, ev: o.ev, at: Date.now() }));
  } catch {
    /* storage off */
  }
}
/* the steps saved for a quality; null: no record on this device and floor version */
export function loadFloorRec(q: string): number | null {
  const n = readFloor()?.n?.[q];
  return Number.isFinite(n) ? Math.max(0, (n as number) | 0) : null;
}
export const loadFloor = (q: string): number => loadFloorRec(q) ?? 0;
export function saveFloor(q: string, n: number) {
  writeFloor((r) => (r.n![q] = n));
}
export const loadFloorEv = (): Record<string, number> => ({ ...readFloor()?.ev });
export function saveFloorEv(k: string, n: number) {
  writeFloor((r) => (r.ev![k] = n));
}
