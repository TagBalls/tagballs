/* Verified solo runs, the page's side (shared/soloLog.ts, server/soloRuns.ts; pages/CoursePlay.tsx): the room's token
   (its seed and clock start, the server's) before the room is made, the run sent at its finish, a run that could not be sent (or that the checker
   failed on: engine, trap) kept here and sent once more on the next visit (at most 5 kept, one more try each; World
   times a resend from its first arrival). Behind SOLO_VERIFY_LIVE (development builds: localStorage tb:soloVerify). */
import stamp from '../../server/room_rs.stamp?raw';
import { buildOfStamp } from '../../server/roomRsBuild';
import type { SoloSubmit } from '../../shared/soloLog';
import type { MapDef } from '../../shared/map';
import { api } from './api';

export const soloBuild = () => buildOfStamp(stamp);
export function soloOn(): boolean {
  
  try {
    return !!import.meta.env.DEV && localStorage.getItem('tb:soloVerify') === '1';
  } catch {
    return false;
  }
}
export type SoloSession = { token: string; seed: number; t0: number };
/* a room's token, or null (a guest, offline, or no answer in `waitMs`: the room is made unchecked) */
export function soloSession(map: string, waitMs = 3000): Promise<SoloSession | null> {
  const ask = api<SoloSession>('/solo/token', { method: 'POST', body: { map } }).then(
    (r) => (typeof r.token === 'string' && Number.isInteger(r.seed) && Number.isFinite(r.t0) ? { token: r.token, seed: r.seed, t0: r.t0 } : null),
    () => null,
  );
  return Promise.race([ask, new Promise<null>((ok) => setTimeout(() => ok(null), waitMs))]);
}

export type SoloAnswer = { ok: true; ticks: number; pb: boolean; held: boolean; rank: number | null } | { ok: false; code: string; error: string };
/* the run sent: World's answer, or null when it did not get there (offline, a server error) */
export async function sendSolo(s: SoloSubmit): Promise<SoloAnswer | null> {
  try {
    return await api<SoloAnswer>('/solo/run', { method: 'POST', body: s });
  } catch (e) {
    const err = e as { status?: number; data?: { code?: string; error?: string }; message?: string };
    if (err.status && err.status < 500 && err.status !== 408) return { ok: false, code: err.data?.code ?? 'no', error: err.data?.error ?? err.message ?? '' };
    return null;
  }
}

const KEY = 'tb:soloPending';
type Pending = { s: SoloSubmit; tries: number };
const readP = (): Pending[] => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Pending[];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
const writeP = (v: Pending[]) => {
  try {
    if (v.length) localStorage.setItem(KEY, JSON.stringify(v.slice(-5)));
    else localStorage.removeItem(KEY);
  } catch { /* no storage: not kept */ }
};
export function keepSolo(s: SoloSubmit) {
  writeP([...readP().filter((p) => p.s.token !== s.token), { s, tries: 0 }]);
}
/* once a page load: each kept run sent once more, then forgotten whatever the answer */
let retried = false;
export async function retrySolo(): Promise<number> {
  if (retried || !soloOn()) return 0;
  retried = true;
  const list = readP().filter((p) => p.tries < 1);
  writeP([]);
  let sent = 0;
  for (const p of list) if (await sendSolo(p.s)) sent++;
  return sent;
}

/* A maker's clear run (server/clearFirst.ts, CLEAR_FIRST_LIVE): the same run and replay on the map the page holds
   (the editor's map, sent with the token ask and the run). The token names the map version (`map`: c: and its hash). */
export type ClearSession = SoloSession & { map: string; hash: string; def: MapDef };
export async function clearSession(def: MapDef): Promise<ClearSession | null> {
  try {
    const r = await api<ClearSession>('/solo/clear-token', { method: 'POST', body: { map: def } });
    return typeof r.token === 'string' && Number.isInteger(r.seed) && Number.isFinite(r.t0) && typeof r.map === 'string' && typeof r.hash === 'string' && !!r.def && typeof r.def === 'object' ? r : null;
  } catch {
    return null;
  }
}
type ClearAnswer = { ok: true; ticks: number; clear: true; stamped: boolean } | { ok: false; code: string; error: string };
export async function sendClear(s: SoloSubmit, def: MapDef): Promise<ClearAnswer | null> {
  /* (the token in a header too: the server refuses a bad one before reading the body, soloRuns.ts) */
  try {
    const res = await fetch('/api/solo/clear', { method: 'POST', headers: { 'content-type': 'application/json', 'x-clear-token': s.token }, body: JSON.stringify({ ...s, def }), credentials: 'same-origin' });
    const data = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
    if (res.ok) return data as ClearAnswer;
    if (res.status < 500 && res.status !== 408) return { ok: false, code: data.code ?? 'no', error: data.error ?? '' };
    return null;
  } catch {
    return null;
  }
}
/* the editor hands the run its map and where to go back (sessionStorage: this tab only); a clear there says so back */
const RUN_KEY = 'tb:clearRun', DONE_KEY = 'tb:clearDone';
type ClearHand = { def: MapDef; back: string };
export function handClear(h: ClearHand) {
  try {
    sessionStorage.setItem(RUN_KEY, JSON.stringify(h));
  } catch { /* no storage: the run page says it has no map */ }
}
export function takeClearHand(): ClearHand | null {
  try {
    const h = JSON.parse(sessionStorage.getItem(RUN_KEY) ?? 'null') as ClearHand | null;
    return h && h.def && typeof h.back === 'string' && h.back.startsWith('/') ? h : null;
  } catch {
    return null;
  }
}
export function markCleared(on: boolean) {
  try {
    if (on) sessionStorage.setItem(DONE_KEY, '1');
    else sessionStorage.removeItem(DONE_KEY);
  } catch { /* no storage */ }
}
export function clearedBack(): boolean {
  try {
    const v = sessionStorage.getItem(DONE_KEY) === '1';
    sessionStorage.removeItem(DONE_KEY);
    return v;
  } catch {
    return false;
  }
}
