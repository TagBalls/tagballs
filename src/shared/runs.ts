/* Run records (Phase 3 "Records and TAS times"): timed solo runs on gravity maps and any map with a course goal.

 A run starts the first tick you move after coming in at a team spawn, and ends when you capture (on a gravity CTF or
 neutral flag map) or when a mode with its own finish says so (Race: server/runTrack.ts finishRun). Popping keeps the
 clock going when you come back at a checkpoint; coming back at a team spawn starts over. Only the server times runs:
 the room measures them (server/runTrack.ts) and home base saves them (server/runs.ts). No client ever sends a time.

 A ghost is the run's path, sampled every GHOST_STEP ticks, in 1/GHOST_Q of a tile, delta coded as zigzag varints and
 base64url'd: about 2 bytes a sample, so a minute is under 3 KB. It plays back translucent beside your next attempt and
 on the records page. Shared, so the browser decodes what the server encodes. */
import type { MapDef, TimedRuns } from './map';
import { TICK_RATE } from './constants';
import { goalOn } from './goal';

export const GHOST_STEP = 3;
const GHOST_Q = 16;
/* a run longer than this isn't kept (10 minutes) */
export const RUN_MAX_TICKS = 10 * 60 * TICK_RATE;
/* nothing finishes in under half a second */
export const RUN_MIN_TICKS = 30;
/* the fastest a ball can plausibly go between two ghost samples (tiles/s): a bomb, boost and spring at once */
export const RUN_MAX_SPEED = 48;

/* ---------- which maps have records ---------- */

/* A map with a course goal: gravity maps you can capture on (capture the flag or neutral flag), and any mode with a
   finish of its own (the Race mode, when it lands, sets mode 'race'). */
export function isCourseMap(def: (Pick<MapDef, 'gravity' | 'mode'> & Partial<Pick<MapDef, 'id' | 'timedRuns' | 'goal'>>) | null | undefined) {
  return timedOf(def)?.kind === 'course';
}

/* A map's timed runs (MapDef.timedRuns): its own setting; else a built-in or generated gravity map you capture on is a
   solo course and a Race map keeps its race boards (racers together); a published map without the setting has none. */
export function timedOf(def: (Pick<MapDef, 'gravity' | 'mode'> & Partial<Pick<MapDef, 'id' | 'timedRuns' | 'goal'>>) | null | undefined): TimedRuns | null {
  if (!def) return null;
  if (def.timedRuns) return def.timedRuns;
  /* (a Reach the goal map is a course: its finishes are runs, shared/goal.ts) */
  if (goalOn(def)) return { kind: 'course', sizes: [1] };
  if (def.id?.startsWith('u-')) return null;
  if (def.mode === 'race') return { kind: 'race', field: 'any' };
  if (def.gravity && (def.mode === 'ctf' || def.mode === 'nf')) return { kind: 'course', sizes: [1] };
  return null;
}
/* the team sizes a course map keeps boards for (1 solo, 2 duo, 3 trio, 4 quad) */
export const runSizes = (def: Parameters<typeof timedOf>[0]): number[] => {
  const t = timedOf(def);
  return t?.kind === 'course' ? [...(t.sizes ?? [1])].sort() : [];
};
export const SIZE_NAME: Record<number, string> = { 1: 'Solo', 2: 'Duo', 3: 'Trio', 4: 'Quad' };
/* the setting as saved (publishing, drafts): only what it can be, for the map's mode */
export function cleanTimedRuns(v: unknown, mode: string | undefined): TimedRuns | undefined {
  const t = v as Partial<TimedRuns> | null | undefined;
  if (!t || typeof t !== 'object') return undefined;
  if (t.kind === 'race' && mode === 'race') return { kind: 'race', ...(t.field === 'any' ? { field: 'any' } : {}) };
  if (t.kind === 'course' && (mode === 'ctf' || mode === 'nf')) {
    const sizes = Array.isArray(t.sizes) ? ([1, 2, 3, 4] as const).filter((n) => t.sizes!.includes(n)) : [];
    return { kind: 'course', ...(sizes.length && !(sizes.length === 1 && sizes[0] === 1) ? { sizes } : {}) };
  }
  return undefined;
}

/* A short fingerprint of what a map plays like (not its name or maker), so an edited map starts a fresh board. Keys
   are sorted, so the same map hashes the same however it was saved. */
export function mapHash(def: MapDef): string {
  const skip = new Set(['id', 'name', 'author', 'description', 'source']);
  const canon = (v: unknown): string => {
    if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
    }
    return JSON.stringify(v) ?? 'null';
  };
  const top = def as unknown as Record<string, unknown>;
  const s = canon(Object.fromEntries(Object.keys(top).filter((k) => !skip.has(k)).map((k) => [k, top[k]])));
  /* FNV-1a, twice with different seeds, for 64 bits */
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x01000193 + 2) >>> 0;
  }
  return a.toString(36) + b.toString(36);
}

/* ---------- time ---------- */

/* 754 ticks → "12.57"; past a minute "1:02.35" */
export function fmtRunTime(ticks: number) {
  const cs = Math.round((ticks * 100) / TICK_RATE);
  const m = Math.floor(cs / 6000), s = Math.floor((cs % 6000) / 100), c = cs % 100;
  return m ? `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}` : `${s}.${String(c).padStart(2, '0')}`;
}

export const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export function weekKey(ms: number) {
  const d = new Date(ms);
  const back = (d.getUTCDay() + 6) % 7;
  return `w${dayKey(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back))}`;
}

/* ---------- ghosts ---------- */

export interface GhostPoint { x: number; y: number; hide?: boolean }
export interface Ghost {
  step: number;
  xs: Float32Array;
  ys: Float32Array;
  /* 1 where the ball was popped (not drawn) */
  hide: Uint8Array;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_IX = new Map([...B64].map((c, i) => [c, i]));
function toB64(bytes: number[]) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const k = Math.min(3, bytes.length - i);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (k > 1 ? B64[(n >> 6) & 63] : '') + (k > 2 ? B64[n & 63] : '');
  }
  return out;
}
function fromB64(s: string): number[] | null {
  const out: number[] = [];
  for (let i = 0; i < s.length; i += 4) {
    const c = [0, 1, 2, 3].map((j) => (i + j < s.length ? B64_IX.get(s[i + j]) : 0));
    if (c.some((v) => v === undefined)) return null;
    const n = (c[0]! << 18) | (c[1]! << 12) | (c[2]! << 6) | c[3]!;
    const k = Math.min(4, s.length - i);
    out.push((n >> 16) & 255);
    if (k > 2) out.push((n >> 8) & 255);
    if (k > 3) out.push(n & 255);
  }
  return out;
}
const zz = (n: number) => (n >= 0 ? n * 2 : -n * 2 - 1);
const unzz = (n: number) => (n % 2 ? -(n + 1) / 2 : n / 2);
function putVar(out: number[], n: number) {
  while (n >= 128) {
    out.push((n % 128) | 128);
    n = Math.floor(n / 128);
  }
  out.push(n);
}

/* "1." then the samples: the first absolute, then (zigzag dx × 2 + hidden, zigzag dy) */
export function encodeGhost(pts: GhostPoint[], step = GHOST_STEP): string {
  const out: number[] = [];
  let px = 0, py = 0;
  pts.forEach((p, i) => {
    const x = Math.round(p.x * GHOST_Q), y = Math.round(p.y * GHOST_Q);
    if (i === 0) {
      putVar(out, zz(x) * 2 + (p.hide ? 1 : 0));
      putVar(out, zz(y));
    } else {
      putVar(out, zz(x - px) * 2 + (p.hide ? 1 : 0));
      putVar(out, zz(y - py));
    }
    px = x;
    py = y;
  });
  return `1.${step}.${toB64(out)}`;
}

export function decodeGhost(s: string | null | undefined): Ghost | null {
  if (typeof s !== 'string') return null;
  const m = /^1\.(\d{1,2})\.([A-Za-z0-9_-]*)$/.exec(s);
  if (!m) return null;
  const bytes = fromB64(m[2]);
  if (!bytes) return null;
  const nums: number[] = [];
  let n = 0, mul = 1;
  for (const b of bytes) {
    n += (b & 127) * mul;
    if (b & 128) mul *= 128;
    else {
      nums.push(n);
      n = 0;
      mul = 1;
    }
  }
  const count = Math.floor(nums.length / 2);
  const xs = new Float32Array(count), ys = new Float32Array(count), hide = new Uint8Array(count);
  let x = 0, y = 0;
  for (let i = 0; i < count; i++) {
    const a = nums[i * 2], b = nums[i * 2 + 1];
    x += unzz(Math.floor(a / 2));
    y += unzz(b);
    hide[i] = a % 2;
    xs[i] = x / GHOST_Q;
    ys[i] = y / GHOST_Q;
  }
  return { step: Math.max(1, Number(m[1])), xs, ys, hide };
}

/* the ghost's ball `t` ticks into its run: between its samples, snapping across a jump (a portal, a respawn); null
   while popped. Past the end it waits where it finished. */
export function ghostAt(g: Ghost, t: number): { x: number; y: number } | null {
  const n = g.xs.length;
  if (!n) return null;
  const k = Math.max(0, t / g.step);
  const i = Math.floor(k);
  if (i >= n - 1) return g.hide[n - 1] ? null : { x: g.xs[n - 1], y: g.ys[n - 1] };
  if (g.hide[i]) return null;
  const f = k - i;
  const x0 = g.xs[i], y0 = g.ys[i], x1 = g.xs[i + 1], y1 = g.ys[i + 1];
  if (g.hide[i + 1] || Math.hypot(x1 - x0, y1 - y0) > 3) return { x: x0, y: y0 };
  return { x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f };
}

/* the ticks a ghost covers */
export const ghostTicks = (g: Ghost) => Math.max(0, g.xs.length - 1) * g.step;

/* Is this path something a ball could do in `ticks`? The right number of samples, and no visible jump faster than
   RUN_MAX_SPEED unless the map can move you at once (portals, swap pads, stairs: `jumps` of those allowed). The
   room measured the run, so this is a second line against a broken or forged report. */
export function ghostProblem(g: Ghost | null, ticks: number, jumps: number): string | null {
  if (!g) return 'no ghost';
  const want = Math.floor(ticks / g.step) + 1;
  if (g.step !== GHOST_STEP) return 'wrong step';
  if (Math.abs(g.xs.length - want) > 2) return `ghost has ${g.xs.length} samples, wanted ${want}`;
  const max = (RUN_MAX_SPEED * g.step) / TICK_RATE + 0.2;
  let fast = 0;
  for (let i = 1; i < g.xs.length; i++) {
    if (g.hide[i] || g.hide[i - 1]) continue;
    if (Math.hypot(g.xs[i] - g.xs[i - 1], g.ys[i] - g.ys[i - 1]) > max && ++fast > jumps) return 'moves faster than a ball can';
  }
  return null;
}

/* ---------- what the API sends ---------- */

export interface RunRow {
  rank: number;
  /* the first member (solo: the runner) */
  userId: number;
  name: string;
  display?: string | null;
  /* a team run: everyone on it, in the order they were seated */
  members?: { userId: number; name: string; display?: string | null }[];
  ticks: number;
  at: number;
}

export interface RunBoard {
  mapId: string;
  mapName: string;
  /* a map with records at all (isCourseMap) */
  course: boolean;
  tas?: number;
  wr?: RunRow;
  /* all time and this week (from Monday, UTC), the top 10 */
  top: RunRow[];
  week: RunRow[];
  /* you: your best and its place */
  you?: RunRow;
  /* with ?ghosts=1: the record's, yours and the TAS run's paths (encodeGhost; a team run's are joined with ~) */
  ghosts?: { wr?: string; pb?: string; tas?: string };
  /* the board's team size, and the sizes this map keeps */
  size: number;
  sizes: number[];
}

/* What a room sends home for a finished run (server/runTrack.ts → server/runs.ts saveRun). */
export interface RunPayload {
  mapId: string;
  /* mapHash of the map the room played, so a run on an older or test copy is refused */
  hash: string;
  /* the runners' accounts, one for a solo run, two to four for a team run (teammates only, nobody else on the field) */
  members: number[];
  ticks: number;
  /* each runner's path (encodeGhost), joined with ~ in the order of members */
  ghost: string;
}

/* what home base answers: saved as a personal best, a new record (and whose it beat), the best before */
export interface RunResult {
  ok: boolean;
  error?: string;
  pb?: boolean;
  wr?: boolean;
  /* your best before this run, and the record before it (ticks) */
  prevPb?: number;
  prevWr?: number;
  rank?: number;
}
