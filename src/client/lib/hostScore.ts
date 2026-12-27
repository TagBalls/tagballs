/* This computer's class for hosting (shared/autoHostLive.ts; the rules: lib/hostClass.ts), from what the page already
   knows: the browser, cores and memory, the connection, the round trip to our nearest server (lib/regionPing.ts),
   Auto quality's steps (game/autoNotch.ts), and the frame times of the last games played here (FrameTally, fed by
   pages/Play.tsx), remembered on this device. */
import { autoDownAt, loadAuto3, savedNotch } from '../game/autoNotch';
import { EMPTY_MEMO, classify, desktopHost, nextMemo, type GameFrames, type HostClass, type HostFacts, type HostMemo, type HostPref } from './hostClass';
import { keptPings } from './regionPing';
import type { Settings } from './settings';

const KEY = 'tb:hostScore';
/* Auto stepped down within this long: at most ok */
const STEPPED_MS = 14 * 24 * 3600_000;
/* a group whose hosted game collapsed starts its next game on our server, if that game is within this long */
const FELL_BACK_MS = 24 * 3600_000;

function loadMemo(): HostMemo {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<HostMemo> | null;
    if (v && Array.isArray(v.p95s)) return { p95s: v.p95s.filter((x) => Number.isFinite(x)), demote: Math.max(0, Math.min(2, v.demote ?? 0)), fellBack: v.fellBack ?? {} };
  } catch {
    /* storage off or bad */
  }
  return EMPTY_MEMO;
}
function saveMemo(m: HostMemo) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...m, at: Date.now() }));
  } catch {
    /* storage off: this page only */
  }
}

type Nav = Navigator & { deviceMemory?: number; connection?: { effectiveType?: string; rtt?: number }; userAgentData?: { mobile?: boolean } };
function hostFacts(): HostFacts {
  const n = navigator as Nav;
  const ua = n.userAgent;
  const mobile = !!n.userAgentData?.mobile || /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && n.maxTouchPoints > 1);
  const browser = /Edg\//.test(ua) ? 'edge' : /Firefox\//.test(ua) ? 'firefox' : /Chrome\//.test(ua) && !/OPR\/|SamsungBrowser/.test(ua) ? 'chrome' : 'other';
  const pings = keptPings();
  const near = pings ? Math.min(...Object.values(pings)) : 0;
  const m = loadMemo();
  return {
    browser,
    mobile,
    cores: n.hardwareConcurrency || 0,
    memGb: n.deviceMemory || 0,
    net: n.connection?.effectiveType ?? '',
    rtt: near || n.connection?.rtt || 0,
    stepped: savedNotch() > 0 || loadAuto3().on.length > 0 || Date.now() - autoDownAt() < STEPPED_MS,
    p95s: m.p95s,
    demote: m.demote,
  };
}

/* the class (tests force one: globalThis.__TB_HOST_CLASS before the page loads, an init script; never in production) */
export function hostClass(): HostClass {
  const forced = (globalThis as { __TB_HOST_CLASS?: HostClass }).__TB_HOST_CLASS;
  if (forced === 'good' || forced === 'ok' || forced === 'slow') return forced;
  try {
    return classify(hostFacts()).cls;
  } catch {
    return 'slow';
  }
}
/* a desktop Chrome, Edge or Firefox (the desktop app too): the only places hosting is offered */
export function hostDesktop(): boolean {
  try {
    return desktopHost(hostFacts());
  } catch {
    return false;
  }
}
export const hostPref = (s: Pick<Settings, 'hostHere'>): HostPref => s.hostHere ?? 'auto';

/* a game ended here (or its page closed): its frames go into the memo */
export function recordGame(g: GameFrames) {
  const was = loadMemo();
  const m = nextMemo(was, g);
  if (m !== was) saveMemo(m);
}
/* this group's last hosted game collapsed here: its next game starts on our server */
export function fellBack(group: string): boolean {
  const at = loadMemo().fellBack[group];
  return !!at && Date.now() - at < FELL_BACK_MS;
}
/* a group's game started from here: the fall back is used up (and old ones go) */
export function groupStarted(group: string) {
  const m = loadMemo();
  const keep = Object.fromEntries(Object.entries(m.fellBack).filter(([k, at]) => k !== group && Date.now() - at < FELL_BACK_MS));
  if (Object.keys(keep).length !== Object.keys(m.fellBack).length) saveMemo({ ...m, fellBack: keep });
}

/* ---------- one game's frames ---------- */

/* the frames (pages/Play.tsx, every frame under a second) while the game is played and the tab is in front, and the
   room's ticks a second when you host it (game/hostCore.ts status.hz): the frame-time p95, the time counted, and
   whether it collapsed: COLLAPSE_SECS seconds in a row under COLLAPSE_FPS frames a second or COLLAPSE_HZ ticks */
const COLLAPSE_SECS = 5, COLLAPSE_FPS = 30, COLLAPSE_HZ = 45;
export class FrameTally {
  /* frame times in 1 ms bins (the last bin: 100 ms or more) */
  private bins = new Uint32Array(101);
  private n = 0;
  ms = 0;
  collapsed = false;
  private secAt = 0;
  private secN = 0;
  private secMs = 0;
  private badRun = 0;
  add(ft: number, now: number, counted: boolean, hz?: number) {
    if (!counted) {
      this.secAt = 0;
      return;
    }
    this.bins[Math.min(100, Math.max(0, Math.round(ft)))]++;
    this.n++;
    this.ms += ft;
    if (!this.secAt) {
      this.secAt = now;
      this.secN = 0;
      this.secMs = 0;
    }
    this.secN++;
    this.secMs += ft;
    if (now - this.secAt >= 1000) {
      const fps = (this.secN * 1000) / Math.max(1, this.secMs);
      const bad = fps < COLLAPSE_FPS || (hz !== undefined && hz < COLLAPSE_HZ);
      this.badRun = bad ? this.badRun + 1 : 0;
      if (this.badRun >= COLLAPSE_SECS) this.collapsed = true;
      this.secAt = now;
      this.secN = 0;
      this.secMs = 0;
    }
  }
  p95(): number {
    if (!this.n) return 0;
    const at = Math.ceil(this.n * 0.95);
    let c = 0;
    for (let i = 0; i < this.bins.length; i++) if ((c += this.bins[i]) >= at) return i;
    return 100;
  }
  take(): { p95: number; ms: number; collapsed: boolean } {
    const r = { p95: this.p95(), ms: Math.round(this.ms), collapsed: this.collapsed };
    this.bins.fill(0);
    this.n = 0;
    this.ms = 0;
    this.collapsed = false;
    this.secAt = 0;
    this.badRun = 0;
    return r;
  }
}
