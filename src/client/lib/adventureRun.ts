import { ADV_RUN, openNodes, stepRun, type RunNow, type TryEnd } from '../../shared/adventure';
import type { MapDef } from '../../shared/map';
import type { SoloSubmit } from '../../shared/soloLog';
import { api } from './api';

export type AdvNode = { n: number; row: number; name: string | null; map?: string; v?: number | string; level?: string; stage: string; off?: boolean };
type ServerRun = {
  id: number; adventure: string; ver: number; test: boolean; state: RunNow['state']; hearts: number; max: number | null; route: number[];
  ticks: number; tries: number; started: number; ends: number; open: number[]; trying?: number; checking?: boolean; held?: boolean;
};
type AdvBest = { ticks: number; hearts: number; route: number[]; at: number; held: boolean };
export type AdvView = {
  id: string; name: string; about: string; state: string; by: string | null; mine: boolean; ver?: number; hearts?: number; start?: number; goal?: number;
  links?: [number, number][]; nodes?: AdvNode[]; clear?: { ticks: number | null; hearts: number | null; at: number } | null; rate?: number; closed?: string;
  /* (its maker: the draft, and whether Publish opens a closed one again) */
  draft?: AdvDraft; reopen?: boolean; why?: string; published?: boolean;
  /* (test: its maker's open test run of the draft) */
  you: { run: ServerRun | null; best: AdvBest | null; cleared?: boolean; test?: ServerRun } | null;
};
type AdvDraft = { ver: number; hearts: number; start: number; goal: number; links: [number, number][]; nodes: AdvNode[]; cleared: boolean; clear?: { ticks: number; hearts: number; at: number } };
type AdvCard = { id: string; name: string; by: string | null; courses: number; hearts: number; created: number; rate?: number; start?: { map: string; stage: string } };
export type AdvList = { adventures: AdvCard[]; total: number; page: number; pages: number; per: number; listed?: false };
export type AdvSort = 'popular' | 'new' | 'todo';

/* the run as the page draws it, signed in or not */
export type PageRun = { guest: boolean; id: number; state: RunNow['state']; hearts: number; max: number; route: number[]; ticks: number; open: number[] };
/* the last try's outcome, shown once on the map */
export type TryNote = { adv: string; node: number; lost: number; back: number; cleared: boolean; flat?: boolean; covered?: boolean; state: RunNow['state']; held?: boolean; run?: PageRun };

const strip = (p: string) => (p.startsWith('/api/') ? p.slice(4) : p);
export const loadAdventure = (id: string) => api<AdvView>(`/adventures/${encodeURIComponent(id)}`, { fresh: true });

/* ---------- making one (pages/AdventureEdit.tsx) ---------- */

export type MineCard = { id: string; name: string; state: string; live: boolean; draft: boolean; updated: number; courses: number; hearts: number | null; why?: string };
export type PickCourse = { map: string; name: string; v: number | string | null; why?: 'clear' | 'kind'; level?: number };
export type PickList = { courses: PickCourse[]; page: number; pages: number; total: number; builtins: PickCourse[] };
export const loadMine = () => api<{ adventures: MineCard[]; max: number }>('/adventures/mine', { fresh: true });
export const loadCourses = (q: string, page: number) => api<PickList>(`/adventures/courses?q=${encodeURIComponent(q)}&page=${page}`, { fresh: true });
export const saveAdventure = (id: string, body: { name?: string; about?: string; def?: unknown }) => api<AdvView>(`/adventures/${encodeURIComponent(id)}`, { method: 'PUT', body });
export const publishAdventure = (id: string) => api<AdvView>(`/adventures/${encodeURIComponent(id)}/publish`, { method: 'POST', body: {} });
export const unpublishAdventure = (id: string) => api<AdvView>(`/adventures/${encodeURIComponent(id)}/unpublish`, { method: 'POST', body: {} });
export const deleteAdventure = (id: string) => api<{ ok: true }>(`/adventures/${encodeURIComponent(id)}`, { method: 'DELETE' });

/* a node's course as it plays (stage defs of live versions are cached by the browser) */
const stages = new Map<string, Promise<MapDef>>();
export function loadStage(url: string): Promise<MapDef> {
  let p = stages.get(url);
  if (!p) {
    p = api<{ map: MapDef }>(strip(url)).then((x) => x.map);
    p.catch(() => stages.delete(url));
    stages.set(url, p);
    if (stages.size > 40) stages.delete(stages.keys().next().value!);
  }
  return p;
}

export const fromServer = (r: ServerRun, max: number): PageRun => ({ guest: false, id: r.id, state: r.state, hearts: r.hearts, max: r.max ?? max, route: r.route, ticks: r.ticks, open: r.open });

/* ---------- signed in ---------- */

export type TryAnswer = { run: ServerRun; try: { lost: number; back: number; flat?: boolean; cleared?: boolean; clean?: boolean; covered?: boolean } | null };
type Err = Error & { status?: number; data?: { c?: string; code?: string; retry?: number; run?: ServerRun; try?: TryAnswer['try'] } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/* a send that World couldn't take yet is sent again, the same body (World keeps its first arrival): every checker full
   this minute (503 adventure.checker, code full, after its retry seconds), the checker's own failure (503, the try
   given back) or a replay of the same try still going (409 adventure.busy) */
async function resend<T>(f: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      const d = (e as Err).data, c = d?.c;
      if (i >= 8 || (c !== 'adventure.checker' && c !== 'adventure.busy')) throw e;
      await wait(c === 'adventure.busy' ? 1500 : d?.code === 'full' ? Math.min(60, Math.max(1, Number(d.retry) || 5)) * 1000 : 2500);
    }
  }
}
export const runOf = (e: unknown): ServerRun | undefined => (e as Err)?.data?.run;
/* a refusal that ended the try (its run and what it cost): another build (422 adventure.badTry, code build: the page is
   old, reload), a check that kept failing (409 adventure.tryAgain, code checker), a refused replay */
export const triedOf = (e: unknown): (TryAnswer & { build: boolean }) | null => {
  const d = (e as Err)?.data;
  return d?.run && d.try ? { run: d.run, try: d.try, build: d.c === 'adventure.badTry' && d.code === 'build' } : null;
};
/* a run; `test`: its maker's test run of the draft (World stamps the draft's clear when it is won) */
export const startRun = (id: string, test = false) => api<{ run: ServerRun; resumed?: boolean }>(`/adventures/${encodeURIComponent(id)}/run`, { method: 'POST', body: test ? { test: true } : {} });
export const endRun = (rid: number) => api<{ run: ServerRun }>(`/adventures/run/${rid}/end`, { method: 'POST', body: {} });
export type TryToken = { token: string; seed: number; t0: number; hash: string; map: string; stage: string; run: ServerRun; closed?: { node: number; lost: number } };
export const askTry = (rid: number, node: number) => resend(() => api<TryToken>(`/adventures/run/${rid}/try`, { method: 'POST', body: { node } }));
export const sendDone = (rid: number, sub: SoloSubmit) => resend(() => api<TryAnswer>(`/adventures/run/${rid}/done`, { method: 'POST', body: sub }));
/* a try left: with the log so far (replayed in part), or the token alone (flat) */
export const sendLeft = (rid: number, body: SoloSubmit | { token: string }) => resend(() => api<TryAnswer>(`/adventures/run/${rid}/left`, { method: 'POST', body }));

/* ---------- a try the page didn't see to its end (a reload, a closed tab) ---------- */

/* the open try, kept in this tab: its token, and the log so far once the page goes */
type KeptTry = { rid: number; node: number; hearts: number; token: string; body?: SoloSubmit };
const tkey = (id: string) => `tb:advTry:${id}`;
export function keepTry(id: string, k: KeptTry | null) {
  try {
    if (k) sessionStorage.setItem(tkey(id), JSON.stringify(k));
    else sessionStorage.removeItem(tkey(id));
  } catch {
    /* (storage off: the next try closes it, World says what it cost) */
  }
}
export function keptTry(id: string): KeptTry | null {
  try {
    const k = JSON.parse(sessionStorage.getItem(tkey(id)) ?? 'null') as KeptTry | null;
    return k && typeof k.rid === 'number' && typeof k.node === 'number' && typeof k.token === 'string' ? k : null;
  } catch {
    return null;
  }
}
/* the page is going (pagehide): the try left with what it played, in a request that outlives the page; a body over the
   browser's limit for that stays kept for the return */
export function leaveAsPageGoes(rid: number, body: SoloSubmit | { token: string }) {
  const url = `/api/adventures/run/${rid}/left`, text = JSON.stringify(body);
  if (text.length > 60_000) return;
  try {
    void fetch(url, { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: text }).catch(() => {});
  } catch {
    try {
      navigator.sendBeacon(url, new Blob([text], { type: 'application/json' }));
    } catch {
      /* (kept for the return) */
    }
  }
}
/* back on the map with a try that was open when the page went: World says where it stands. Still checking: asked again;
   still open (the request didn't arrive): the kept log sent now; closed: what it cost, from the hearts it took */
export async function settleTry(id: string, run: ServerRun | null, reload: () => Promise<ServerRun | null>): Promise<{ run: ServerRun | null; note: TryNote | null }> {
  const k = keptTry(id);
  for (let i = 0; run?.trying !== undefined && run.checking && i < 40; i++) {
    await wait(1500);
    run = await reload();
  }
  if (!k || !run || k.rid !== run.id) {
    if (k && !run?.checking) keepTry(id, null);
    return { run, note: null };
  }
  if (run.trying === k.node && !run.checking) {
    const a = await sendLeft(k.rid, k.body ?? { token: k.token }).catch((e) => (triedOf(e) ?? (runOf(e) ? { run: runOf(e)!, try: null } : null)));
    keepTry(id, null);
    if (!a) return { run: await reload(), note: null };
    return { run: a.run, note: a.try ? { adv: id, node: k.node, lost: a.try.lost, back: a.try.back, cleared: !!a.try.cleared, flat: a.try.flat, state: a.run.state, run: fromServer(a.run, a.run.max ?? k.hearts) } : null };
  }
  keepTry(id, null);
  if (run.trying !== undefined) return { run, note: null };
  return { run, note: { adv: id, node: k.node, lost: Math.max(0, k.hearts - run.hearts), back: 0, cleared: false, state: run.state } };
}

/* ---------- a guest ---------- */

type GuestSave = { ver: number; run: RunNow; started: number };
const key = (id: string) => `tb:adv:${id}`;
function readGuest(id: string, ver: number, now = Date.now()): GuestSave | null {
  try {
    const raw = localStorage.getItem(key(id));
    const g = raw ? (JSON.parse(raw) as GuestSave) : null;
    if (!g || g.ver !== ver || !g.run || !Array.isArray(g.run.route) || g.started + ADV_RUN.keepMs <= now) return null;
    return g;
  } catch {
    return null;
  }
}
function writeGuest(id: string, g: GuestSave | null) {
  try {
    if (g) localStorage.setItem(key(id), JSON.stringify(g));
    else localStorage.removeItem(key(id));
  } catch {
    /* (storage off: the run lasts this page) */
  }
}
type Graph = { hearts: number; start: number; goal: number; nodes: { n: number }[]; links: [number, number][] };
const guestPage = (def: Graph, g: GuestSave): PageRun => ({ guest: true, id: 0, state: g.run.state, hearts: g.run.hearts, max: def.hearts, route: g.run.route, ticks: g.run.ticks, open: g.run.state === 'on' ? openNodes(def as never, g.run.route) : [] });
/* the guest's run on this version: kept, or null */
export function guestRun(id: string, ver: number, def: Graph): PageRun | null {
  const g = readGuest(id, ver);
  return g ? guestPage(def, g) : null;
}
export function guestStart(id: string, ver: number, def: Graph): PageRun {
  const g: GuestSave = { ver, started: Date.now(), run: { state: 'on', hearts: def.hearts, route: [], ticks: 0, tried: [] } };
  writeGuest(id, g);
  return guestPage(def, g);
}
export const guestEnd = (id: string) => writeGuest(id, null);
/* a guest's try, counted here as World counts one */
export function guestStep(id: string, ver: number, def: Graph, node: number, end: TryEnd): { run: PageRun; note: TryNote } | null {
  const g = readGuest(id, ver) ?? { ver, started: Date.now(), run: { state: 'on' as const, hearts: def.hearts, route: [], ticks: 0, tried: [] } };
  if (g.run.state !== 'on' || !openNodes(def as never, g.run.route).includes(node)) return null;
  const s = stepRun(def, g.run, node, end);
  const next = { ...g, run: s.run };
  writeGuest(id, next);
  const run = guestPage(def, next);
  return { run, note: { adv: id, node, lost: s.lost, back: s.back, cleared: s.cleared, ...(end.kind === 'done' ? { covered: end.covered } : {}), state: s.run.state, run } };
}

/* ---------- the note the map shows once after a try ---------- */
let note: TryNote | null = null;
export const setTryNote = (n: TryNote | null) => void (note = n);
export function takeTryNote(adv: string): TryNote | null {
  const n = note && note.adv === adv ? note : null;
  if (n) note = null;
  return n;
}

/* the cost line, said once in this browser at the first heart lost */
export function costSeen(): boolean {
  try {
    if (localStorage.getItem('tb:advCost') === '1') return true;
    localStorage.setItem('tb:advCost', '1');
  } catch {
    /* (no storage: said each time) */
  }
  return false;
}
