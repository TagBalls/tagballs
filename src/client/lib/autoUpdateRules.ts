import type { Phase } from '../../shared/protocol';

export type UpdateWhy = 'build' | 'chunk' | 'proto';

export interface GameMoment {
  /* null while joining (no state yet) */
  phase: Phase | null;
  /* this tab runs the game (practice, Sandbox, editor's Play here, hosting) */
  inTab: boolean;
  /* leaving now costs something (a ranked or counted game, a cup match, a host's game) */
  costs: boolean;
  /* the socket closed (the drop screen has its own reload) */
  closed: boolean;
  /* how long in this phase */
  phaseMs: number;
  /* the game's end is still being shown (its slow motion and replay, or the result not up yet): the end screen comes
     back after the load (lib/endKeepRules.ts), the moment before it can't */
  ending?: boolean;
}

export interface Moment {
  game: GameMoment | null;
  editor: boolean;
  hidden: boolean;
  hiddenMs: number;
  /* since the last key, click or touch */
  idleMs: number;
  typing: boolean;
  dialog: boolean;
  /* music playing, a game kept behind the page (router.ts holdFreshNavWhile) */
  held: boolean;
  sinceLoadMs: number;
}

const IDLE_MS = 120_000;
const HIDDEN_MS = 30_000;
const LOAD_MS = 20_000;
const ENDED_MS = 5_000;

/* '' when it may load now, else why not (shown nowhere; tests and the page's data-auto-update read it) */
export function waitReason(m: Moment, why: UpdateWhy, idleMs = IDLE_MS): string {
  if (why === 'proto') return '';
  if (why === 'build' && m.sinceLoadMs < LOAD_MS) return 'just loaded';
  if (m.editor) return 'editor';
  if (m.typing) return 'typing';
  if (m.dialog) return 'dialog';
  const g = m.game;
  if (g) {
    /* (still joining: a page file it needs may reload it; a new build waits for the game) */
    if (!g.phase) return why === 'chunk' ? '' : 'joining';
    if (g.inTab) return 'game in this tab';
    if (g.closed) return 'game dropped';
    if (g.costs) return 'leaving costs';
    if (g.phase !== 'warmup' && g.phase !== 'ended') return 'in play';
    if (g.phase === 'ended' && (g.phaseMs < ENDED_MS || g.ending)) return 'end screen';
    if (!m.hidden && m.idleMs < 3_000) return 'active';
    return '';
  }
  if (why === 'chunk') return '';
  /* (between games the game's own music may stop for the load; off a game it waits: router.ts holdFreshNavWhile) */
  if (m.held) return 'held';
  if (m.hidden && m.hiddenMs >= HIDDEN_MS) return '';
  if (!m.hidden && m.idleMs >= idleMs) return '';
  return m.hidden ? 'hidden briefly' : 'active';
}

/* ---------- the loop guard ---------- */
export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}
export const GUARD_KEY = 'tb:auto-update';
const GUARD_RESET_MS = 6 * 3600_000;
interface Tries {
  to: string;
  from: string;
  n: number;
  at: number;
  why: UpdateWhy;
  said?: boolean;
}
const read = (s: KV): Tries | null => {
  try {
    const v = JSON.parse(s.getItem(GUARD_KEY) ?? 'null') as Tries | null;
    return v && typeof v.to === 'string' && typeof v.n === 'number' ? v : null;
  } catch {
    return null;
  }
};

/* the next try toward `to` from this page (`from`, its own entry file): 'plain' first, 'fresh' second, null once both
   were used (no loop) */
export function nextTry(s: KV, to: string, from: string, why: UpdateWhy, now: number): 'plain' | 'fresh' | null {
  const t = read(s);
  const n = t && t.to === to && now - t.at < GUARD_RESET_MS ? t.n : 0;
  if (n >= 2) return null;
  try {
    s.setItem(GUARD_KEY, JSON.stringify({ to, from, n: n + 1, at: now, why }));
  } catch {
    /* storage off: no guard, so no automatic load */
    return null;
  }
  return n === 0 ? 'plain' : 'fresh';
}

