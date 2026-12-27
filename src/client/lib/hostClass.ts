/* What this computer can host (shared/autoHostLive.ts): the rules only, no browser calls (lib/hostScore.ts gathers the
   facts and keeps the memo; scripts/hosted-auto-test.ts runs these). */
import { AUTO_HOST_MIN_BOTS } from '../../shared/autoHostLive';

export type HostClass = 'good' | 'ok' | 'slow';
/* Settings, Network: Host games on this computer (missing = auto) */
export type HostPref = 'auto' | 'always' | 'never';

export interface HostFacts {
  /* a desktop browser that runs the room well: Chrome, Edge or Firefox (the desktop app is Chrome); never a phone */
  browser: 'chrome' | 'edge' | 'firefox' | 'other';
  mobile: boolean;
  /* navigator.hardwareConcurrency, deviceMemory (GB, Chrome caps it at 8); 0: not told */
  cores: number;
  memGb: number;
  /* navigator.connection.effectiveType ('' not told), and the round trip to our nearest server (ms, 0 not measured) */
  net: string;
  rtt: number;
  /* Auto quality (game/autoNotch.ts) settled below the full picture here, or stepped down lately */
  stepped: boolean;
  /* the frame-time p95 (ms) of the last games here, newest last (lib/hostScore.ts FrameTally) */
  p95s: number[];
  /* classes taken off after a hosted game whose frames collapsed (each smooth game gives one back) */
  demote: number;
}

/* the lines */
const LINE = {
  /* a smooth game: its frame-time p95 under this (50 fps), at least SMOOTH_MS of play */
  smoothP95: 20,
  smoothMs: 60_000,
  /* frames slower than this p95 (30 fps) make a slow computer */
  slowP95: 34,
  /* a game shorter than this tells us nothing (unless it collapsed) */
  minMs: 20_000,
  /* cores and memory for good, and at or under which a computer is slow */
  goodCores: 6,
  goodMemGb: 8,
  slowCores: 2,
  slowMemGb: 2,
  /* ms to our nearest server: good at or under, slow over */
  goodRtt: 120,
  slowRtt: 250,
  /* games remembered */
  keep: 5,
} as const;

const ORDER: HostClass[] = ['good', 'ok', 'slow'];
const worse = (a: HostClass, b: HostClass) => (ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b);

/* the frame-time p95 the class goes by: the middle of the last games (the lower middle of an even count, so one bad
   game among smooth ones doesn't count; a collapse while hosting counts through `demote`) */
function framesP95(p95s: readonly number[]): number {
  if (!p95s.length) return 0;
  const s = [...p95s].sort((a, b) => a - b);
  return s[(s.length - 1) >> 1];
}

/* good, ok or slow, and why it isn't better */
export function classify(f: HostFacts): { cls: HostClass; why: string[] } {
  const why: string[] = [];
  let cls: HostClass = 'good';
  const cap = (c: HostClass, w: string) => {
    if (c !== 'good') why.push(w);
    cls = worse(cls, c);
  };
  if (f.mobile) cap('slow', 'phone');
  if (f.browser === 'other') cap('slow', 'browser');
  if (f.cores) cap(f.cores <= LINE.slowCores ? 'slow' : f.cores < LINE.goodCores ? 'ok' : 'good', `${f.cores} cores`);
  if (f.memGb) cap(f.memGb <= LINE.slowMemGb ? 'slow' : f.memGb < LINE.goodMemGb ? 'ok' : 'good', `${f.memGb} GB`);
  if (f.net) cap(f.net === 'slow-2g' || f.net === '2g' ? 'slow' : f.net === '4g' ? 'good' : 'ok', `network ${f.net}`);
  if (f.rtt) cap(f.rtt > LINE.slowRtt ? 'slow' : f.rtt > LINE.goodRtt ? 'ok' : 'good', `${Math.round(f.rtt)} ms`);
  if (f.stepped) cap('ok', 'Auto stepped down');
  const p = framesP95(f.p95s);
  if (!p) cap('ok', 'no games measured');
  else cap(p > LINE.slowP95 ? 'slow' : p > LINE.smoothP95 ? 'ok' : 'good', `frames ${Math.round(p)} ms`);
  if (f.demote > 0) {
    const i = Math.min(ORDER.length - 1, ORDER.indexOf(cls) + f.demote);
    if (ORDER[i] !== cls) why.push('a hosted game slowed down');
    cls = ORDER[i];
  }
  return { cls, why };
}

/* ---------- the memo of games ---------- */

export interface HostMemo {
  p95s: number[];
  demote: number;
  /* groups whose next game starts on our server: a hosted game of theirs collapsed here (group code: when) */
  fellBack: Record<string, number>;
}
export const EMPTY_MEMO: HostMemo = { p95s: [], demote: 0, fellBack: {} };

/* one game played here: its frames, whether they collapsed, and whether you hosted it (and for which group) */
export interface GameFrames {
  p95: number;
  ms: number;
  collapsed: boolean;
  hosting: boolean;
  group?: string;
}
/* A hosted game whose frames collapsed takes a class off and sends its group's next game back to our server (nothing
   moves mid-game); a later smooth game (any game) gives one back. */
export function nextMemo(m: HostMemo, g: GameFrames): HostMemo {
  if (g.ms < LINE.minMs && !g.collapsed) return m;
  const out: HostMemo = { p95s: m.p95s, demote: m.demote, fellBack: { ...m.fellBack } };
  if (g.p95 > 0 && g.ms >= LINE.minMs) out.p95s = [...m.p95s, Math.round(g.p95 * 10) / 10].slice(-LINE.keep);
  if (g.hosting && g.collapsed) {
    out.demote = Math.min(2, m.demote + 1);
    if (g.group) out.fellBack[g.group] = Date.now();
  } else if (!g.collapsed && g.p95 > 0 && g.p95 <= LINE.smoothP95 && g.ms >= LINE.smoothMs && m.demote > 0) out.demote = m.demote - 1;
  return out;
}

/* ---------- where a group's game starts ---------- */

interface WhereCtx {
  cls: HostClass;
  /* a desktop Chrome, Edge or Firefox (or the desktop app): phones and other browsers never host, whatever the setting */
  desktop: boolean;
  pref: HostPref;
  /* this browser can run a room (workers and sockets), and the site's relay is set up (undefined: still asking) */
  canHost: boolean;
  ready: boolean | undefined;
  signedIn: boolean;
  /* a private custom game (not a sandbox: that already runs in the tab) */
  custom: boolean;
  party: boolean;
  /* the bots that would fill the empty seats */
  bots: number;
  /* this group's last hosted game collapsed here */
  fellBack: boolean;
}
/* show: the Where row offers My computer; on: it starts there unless you switch it off for this game */
export function hostChoice(c: WhereCtx): { show: boolean; on: boolean } {
  if (!c.custom || !c.canHost || !c.desktop || c.pref === 'never') return { show: false, on: false };
  /* a slow computer is never asked (Always is yours to pick in Settings) */
  if (c.cls === 'slow' && c.pref !== 'always') return { show: false, on: false };
  const can = c.ready === true && c.signedIn && !c.party && !c.fellBack;
  const on = can && (c.pref === 'always' || (c.cls === 'good' && c.bots >= AUTO_HOST_MIN_BOTS));
  return { show: true, on };
}

/* a computer that can host at all (the Settings row shows there) */
export const desktopHost = (f: Pick<HostFacts, 'mobile' | 'browser'>) => !f.mobile && f.browser !== 'other';

/* the bots a group's custom game would have: empty seats on the two teams, when bots are on */
export function groupBots(priv: { bots: boolean; teamSize: number }, members: readonly { col: string }[]): number {
  if (!priv.bots) return 0;
  const playing = members.filter((m) => m.col !== 'spec').length;
  return Math.max(0, priv.teamSize * 2 - playing);
}
