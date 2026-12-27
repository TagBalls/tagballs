
interface ReplayFxPrefs {
  emotes: boolean;
  /* the game's toasts and center callouts (scored, took the flag, TRIPLE POP, HATTY, SHOWBOAT ...) */
  banners: boolean;
  /* ground tag sprays */
  sprays: boolean;
}
const REPLAY_FX_KEY = 'tb:replayFx';

let cached: ReplayFxPrefs | null = null;

export function replayFxPrefs(): ReplayFxPrefs {
  if (cached) return cached;
  let raw: unknown = null;
  try {
    raw = JSON.parse(localStorage.getItem(REPLAY_FX_KEY) ?? 'null');
  } catch {
    /* (blocked storage, or a bad value: all on) */
  }
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  cached = { emotes: o.emotes !== false, banners: o.banners !== false, sprays: o.sprays !== false };
  return cached;
}

