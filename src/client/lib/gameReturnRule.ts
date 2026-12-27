/* What happens when your kept game's next game starts while another page shows (lib/gameReturn.ts): pure, so
   scripts/game-return-test.ts runs it in Node over every case. */
/* Settings > Controls > Between games: 'go' Take me to my game (the default: a warning bar, then the game), 'ask' (the
   bar, no switch), 'never'. A setting never chosen is 'go'; the old 'always' (no warning) folds into 'go'. */
type ReturnChoice = 'go' | 'ask' | 'never';
export const returnChoice = (v: unknown): ReturnChoice => (v === 'ask' || v === 'never' ? v : 'go');
interface ReturnFacts { hidden: boolean; seated: boolean; typing: boolean; guarded: boolean; setting: ReturnChoice }
/* go: to the game now; banner: the bar; warn: the bar says "taking you there" and switches after switchAfter; remind:
   the Game starting reminder (title, sound, note) */
interface ReturnPlan { go: boolean; banner: boolean; warn: boolean; remind: boolean }

export function decideReturn(f: ReturnFacts): ReturnPlan {
  if (!f.seated || f.setting === 'never') return { go: false, banner: false, warn: false, remind: false };
  const blocked = f.typing || f.guarded;
  if (f.hidden) return { go: !blocked, banner: blocked, warn: false, remind: true };
  const warn = f.setting === 'go' && !blocked;
  return { go: false, banner: true, warn, remind: false };
}

/* the warning's length: about 2 s before kickoff, and never less than 3 s of the bar shown (a short countdown, or the
   bar shown late: 3 s after it appeared, even past kickoff). kickoffMs: from the bar appearing to kickoff. */
const WARN_BEFORE_KICKOFF_MS = 2000;
const MIN_WARN_MS = 3000;
export const switchAfter = (kickoffMs: number) => Math.max(MIN_WARN_MS, kickoffMs - WARN_BEFORE_KICKOFF_MS);
