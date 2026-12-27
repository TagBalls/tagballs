
type LookButtonState = 'off' | 'starting' | 'looking' | 'found' | 'error' | 'na';
export type LookBlock = '' | 'people' | 'match';
type LookClick = 'start' | 'panel' | 'retry' | null;

interface LookButtonIn {
  /* Settings lookOneClick: off, a click starts at once */
  oneClick?: boolean;
  looking: boolean;
  found: boolean;
  err: boolean;
  starting: boolean;
  block: LookBlock;
}

const lookOffTip = (game = 'Capture the flag') => `Look for ${game}`;
const LOOK_BLOCK_TIP: Record<Exclude<LookBlock, ''>, string> = {
  people: 'You’re playing with people',
  match: 'Not during a cup or scrim match',
};

export function lookButtonOf(i: LookButtonIn): { state: LookButtonState; click: LookClick; cancel: boolean } {
  if (i.found) return { state: 'found', click: null, cancel: false };
  if (i.looking) return { state: 'looking', click: 'panel', cancel: true };
  if (i.starting) return { state: 'starting', click: null, cancel: false };
  if (i.err) return { state: 'error', click: 'retry', cancel: false };
  if (i.block) return { state: 'na', click: null, cancel: false };
  return { state: 'off', click: i.oneClick ? 'start' : 'panel', cancel: false };
}

/* the lines the joiner looks for (lib/joiner.ts lookLine): Capture the flag's and Eggball's */
const LOOK_LINES = new Set(['any', 'ctf', 'nf', 'egg']);
/* `game`: the game the look is (or would be) for, by name ("Capture the flag", "Eggball") */
/* `stopped`: the player stopped looking themselves; off, it says so ("Stopped · Look for Capture the flag") until they
   start again (lib/waitLine.ts lookStopped) */
export function lookButtonTip(state: LookButtonState, o: { block: LookBlock; line: string; game?: string; stopped?: boolean; play?: { line: string; label: string } }): string {
  const game = o.game ?? 'Capture the flag';
  if (state === 'looking') return o.line;
  if (state === 'found') return `Game found · ${game}`;
  if (state === 'starting') return `Looking for ${game}…`;
  if (state === 'error') return `Couldn’t look for ${game} · Try again`;
  if (state === 'na' && o.block) return LOOK_BLOCK_TIP[o.block];
  if (o.stopped) return `Stopped · ${lookOffTip(game)}`;
  if (o.play && !LOOK_LINES.has(o.play.line)) return `Play continues ${o.play.label}. This looks for ${game}.`;
  return lookOffTip(game);
}

/* where the circle shows at all: the joiner on, a device that can play (phones and tablets watch, game/joinUrl.ts),
   or a look already going there */
export const lookButtonShown = (o: { joinerOn: boolean; touch: boolean; active: boolean }) => o.active || (o.joinerOn && !o.touch);
