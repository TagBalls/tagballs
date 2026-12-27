const KEY = 'tagballs.breaks';
/* back to back: the next game ended within this long of the last one (lobby, vote and countdown fit easily) */
const GAP_MS = 10 * 60_000;
const STREAK_STEP = 10;
const DAY_FIRST_MS = 2 * 3600_000;
const DAY_STEP_MS = 3600_000;

interface State { day: string; ms: number; streak: number; lastEnd: number; shownStreak: number; shownMs: number }

const today = () => new Date().toLocaleDateString('en-CA');
function read(): State {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as State | null;
    if (s && s.day === today()) return s;
    return { day: today(), ms: 0, streak: s && Date.now() - s.lastEnd < GAP_MS ? s.streak : 0, lastEnd: s?.lastEnd ?? 0, shownStreak: 0, shownMs: 0 };
  } catch {
    return { day: today(), ms: 0, streak: 0, lastEnd: 0, shownStreak: 0, shownMs: 0 };
  }
}
function write(s: State) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage off: no reminders, nothing breaks */
  }
}

/* A game you played in just ended, after `playedMs` of play. Returns the reminder to show, if one is due. */
export function noteGamePlayed(playedMs: number, now = Date.now()): string | null {
  const s = read();
  s.streak = now - s.lastEnd < GAP_MS ? s.streak + 1 : 1;
  s.lastEnd = now;
  s.ms += Math.max(0, Math.min(playedMs, 30 * 60_000));
  let msg: string | null = null;
  const hours = Math.floor(s.ms / 3600_000);
  if (s.ms >= DAY_FIRST_MS && s.ms - s.shownMs >= DAY_STEP_MS) {
    s.shownMs = s.ms;
    msg = `You've played about ${hours} hours today. A short break helps your aim.`;
  } else if (s.streak >= STREAK_STEP && s.streak - s.shownStreak >= STREAK_STEP) {
    s.shownStreak = s.streak;
    msg = `${s.streak} games in a row. Stretch, grab some water?`;
  }
  write(s);
  return msg;
}

/* The rested bonus (server/records.ts RESTED), for signed-in players: when the server says a break now earns it
   ('new' the game the session got long enough, 'still' after), a reminder that's showing mentions it, and the game
   that made the session long enough gets one of its own. */
const RESTED_LINE = 'Back in 20 min: rested bonus.';
export function restedNudge(msg: string | null, ready: 'new' | 'still' | undefined): string | null {
  if (!ready) return msg;
  if (msg) return `${msg} ${RESTED_LINE}`;
  return ready === 'new' ? `Take a break. ${RESTED_LINE}` : null;
}
