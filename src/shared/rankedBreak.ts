import type { Phase } from './protocol';
import type { RankedState } from './ranked';

const g = globalThis as { __TB_RANKED_BREAK?: boolean | string };
/* on by default (tests force either way with globalThis.__TB_RANKED_BREAK) */
const RANKED_BREAK_LIVE = true;
export const rankedBreakOn = () => (g.__TB_RANKED_BREAK === undefined ? RANKED_BREAK_LIVE : g.__TB_RANKED_BREAK === true || g.__TB_RANKED_BREAK === '1' || g.__TB_RANKED_BREAK === 'true');

export const RANKED_BREAK = {
  /* input this recent counts as active (auto join) */
  activeMs: 30_000,
  /* the latest the move may come after the go */
  capMs: 15_000,
  /* overtime without a sub search (P1a): the move after this */
  otMs: 3000,
  /* overtime with a sub search (P1b): the move once a sub is on the way, at the latest after this */
  subMs: 10_000,
  /* an auto join whose page has not polled this long when the lobby goes is counted as not joined */
  quietMs: 5000,
};

/* where the player is in their Casual game: popped, a wait (no play: warm-up, countdown, the end screen, watching),
   carrying a flag, overtime, or plain play */
export type RkMoment = 'pop' | 'wait' | 'carry' | 'ot' | 'live';
const RK_MOMENTS: readonly RkMoment[] = ['pop', 'wait', 'carry', 'ot', 'live'];
const isRkMoment = (x: unknown): x is RkMoment => typeof x === 'string' && (RK_MOMENTS as readonly string[]).includes(x);

/* the moment from what the game page knows: the phase (null: joining), watching, the ball alive, holding a flag */
export function momentOf(p: { phase: Phase | null; spec: boolean; alive: boolean; carry: boolean }): RkMoment {
  if (!p.phase || p.phase === 'warmup' || p.phase === 'countdown' || p.phase === 'ended' || p.spec) return 'wait';
  if (p.carry) return 'carry';
  if (p.phase === 'overtime') return 'ot';
  return p.alive ? 'live' : 'pop';
}
/* The rooms the pull leaves from: public Casual team flag games only, a joiner room (CTF, NF or Any's deck) or an
   ordinary public room, two or more a side. Never a duel (its forfeit stays: a pull would lose it), Open Field Masters,
   Lives, a Hangout, a mini-game or any other mode, a private, cup, scrim, sandbox or ranked room: their players press
   Join and leave at once, as before. */
export function pullsFrom(r: { id: string; mode: string; private?: boolean; cup?: unknown; scrim?: unknown; sandbox?: unknown; ranked?: boolean; teamSize: number; lives?: boolean }): boolean {
  if (r.private || r.cup || r.scrim || r.sandbox || r.ranked || r.lives) return false;
  if (r.mode !== 'ctf' && r.mode !== 'nf') return false;
  return r.teamSize > 1 && /^pub-[a-z]+-/.test(r.id) && !/^pub-[a-z]+-(duel|ofm)-/.test(r.id);
}
/* a moment the player may leave at once */
const isBreak = (mo: RkMoment) => mo === 'pop' || mo === 'wait';

/* the poll's two params (page side): '' when off or not in a Casual game */
export function breakParams(on: boolean, mo: RkMoment | null, idleMs: number): string {
  if (!on || !mo) return '';
  return `&mo=${mo}&ia=${Math.max(0, Math.min(3600, Math.floor(idleMs / 1000)))}`;
}
/* World's read of them: null for anything else */
export function parseBreak(mo: unknown, ia: unknown): { mo: RkMoment; idle: number } | null {
  if (!isRkMoment(mo)) return null;
  const n = Number(ia);
  if (typeof ia !== 'string' || !/^\d{1,4}$/.test(ia) || !Number.isFinite(n)) return null;
  return { mo, idle: n * 1000 };
}

/* World: does this lobby member count as joined without a press? In a Casual game (its page said a moment) and active */
export function autoJoins(state: RankedState | null, b: { mo: RkMoment; idle: number } | null | undefined): boolean {
  return (state === 'playing' || state === 'end') && !!b && b.idle <= RANKED_BREAK.activeMs;
}

/* The page: leave the Casual game for the ranked room now? `mo`: its moment (null: not in a Casual game, go at once);
   `waited`: ms since the page heard the go; `sub`: World says a sub is on the way; `look`: World is looking for one */
export function pullReady(mo: RkMoment | null, waited: number, o: { sub?: boolean; look?: boolean } = {}): boolean {
  if (!mo || waited >= RANKED_BREAK.capMs) return true;
  if (isBreak(mo)) return true;
  if (mo === 'ot') return !!o.sub || waited >= (o.look ? RANKED_BREAK.subMs : RANKED_BREAK.otMs);
  return false;
}
