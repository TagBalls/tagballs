/* The tutorial's steps and saved progress (this browser only), shared by the tutorial and the How to play page. */

export const STEPS = ['roll', 'spikes', 'boost', 'grab', 'home', 'carrier', 'powerup', 'bomb', 'finish'] as const;
export type StepId = (typeof STEPS)[number];

export const STEP_TITLE: Record<StepId, string> = {
  roll: 'Roll',
  spikes: 'Spikes',
  boost: 'Boost',
  grab: 'Grab the flag',
  home: 'Bring it home',
  carrier: 'Pop a carrier',
  powerup: 'Powerups',
  bomb: 'Bomb',
  finish: 'Beat a bot',
};

export type Mark = 'done' | 'skipped';
export interface Progress {
  /* index of the current step; STEPS.length when finished */
  step: number;
  marks: Partial<Record<StepId, Mark>>;
}

const KEY = 'tb:tutorial:v1';

export function loadProgress(): Progress {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Progress | null;
    if (p && typeof p.step === 'number' && p.marks && typeof p.marks === 'object') {
      return { step: Math.max(0, Math.min(STEPS.length, Math.floor(p.step))), marks: p.marks };
    }
  } catch {
    /* storage blocked or junk: start fresh */
  }
  return { step: 0, marks: {} };
}

export function saveProgress(p: Progress) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* private mode: progress just isn't kept */
  }
}

/* The reward for finishing: the Graduate flair and 100 credits, once per account. Claimed when the tutorial ends,
   or on signing in later for a guest who finished it. Returns what was new (nothing if already claimed). */
export async function claimTutorialReward(userId: number): Promise<{ flair: string | null; credits: number } | null> {
  const key = `tb:tutorial-claimed:${userId}`;
  try {
    if (localStorage.getItem(key)) return null;
  } catch {}
  if (loadProgress().step < STEPS.length) return null;
  const { api } = await import('./api');
  try {
    const r = await api<{ flair: string | null; credits: number }>('/tutorial/complete', { method: 'POST' });
    try {
      localStorage.setItem(key, '1');
    } catch {}
    return r;
  } catch {
    return null;
  }
}
