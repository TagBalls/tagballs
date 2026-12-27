/* The ranked pull on the page (shared/rankedBreak.ts): where this player is in a public Casual game, asked of the game
   page (pages/Play.tsx sets the probe while a Casual game is open), and how long since their last key, click or touch
   anywhere on the site. Read by the ranked line's poll (lib/rankedLine.ts) and its move into a ranked room. No timers;
   four passive listeners, added once. */
import type { RkMoment } from '../../shared/rankedBreak';
import { isJoinerRoom } from '../../shared/joinerRules';

/* (room, team: the Casual game and your side in it, 0 watching) */
interface BreakNow { mo: RkMoment; room: string; team: number }
let probe: (() => BreakNow | null) | null = null;
export function setBreakProbe(f: () => BreakNow | null) {
  probe = f;
  return () => {
    if (probe === f) probe = null;
  };
}
/* the Casual game's moment now, null when no Casual game is open */
export function breakNow(): BreakNow | null {
  try {
    return probe?.() ?? null;
  } catch {
    return null;
  }
}

let lastInput = Date.now();
let listening = false;
function listen() {
  if (listening || typeof addEventListener !== 'function') return;
  listening = true;
  const f = () => void (lastInput = Date.now());
  for (const e of ['keydown', 'pointerdown', 'touchstart', 'wheel']) addEventListener(e, f, { capture: true, passive: true });
}
/* ms since the last input (from the first ask on, or since the page loaded) */
export function idleMs(now = Date.now()): number {
  listen();
  return Math.max(0, now - lastInput);
}
/* the poll's room and team for a Casual joiner game (P1b's sub search): '' elsewhere */
export const joinerParams = (b: BreakNow | null) => (b && isJoinerRoom(b.room) && (b.team === 1 || b.team === 2) ? `&rr=${encodeURIComponent(b.room)}&rt=${b.team}` : '');
