const END_KEEP_KEY = 'tb:auto-update-end';
/* an end screen kept longer than this is stale whatever the room says (stay and chat is capped well under it) */
const END_KEEP_MS = 10 * 60_000;
/* how far the page's guess of the room's clock may be off, in seconds, either way */
const SLACK_S = 3;

interface KeptEnd<E = unknown> {
  room: string;
  /* the room's tick and the wall clock when kept */
  tick: number;
  at: number;
  score: [number, number];
  end: E;
  /* this page's own map votes, so its picks show as before */
  mine?: string[];
}

interface EndNow {
  room: string | undefined;
  phase: string | undefined;
  tick: number;
  score: [number, number] | undefined;
  at: number;
}

interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export function keptOf<E>(c: { room?: { id: string } | null; state: { phase: string; score: [number, number] }; end?: E | null; myVotes?: Iterable<string> }, tick: number, at: number): KeptEnd<E> | null {
  if (c.state.phase !== 'ended' || !c.end || !c.room) return null;
  return { room: c.room.id, tick, at, score: c.state.score, end: c.end, mine: c.myVotes ? [...c.myVotes] : undefined };
}

/* true when kept (false: storage refused it, so the update has to wait) */
export function keepEnd<E>(kv: KV | null, k: KeptEnd<E>): boolean {
  if (!kv) return false;
  try {
    kv.setItem(END_KEEP_KEY, JSON.stringify(k));
    return kv.getItem(END_KEEP_KEY) !== null;
  } catch {
    return false;
  }
}

/* '' when the kept end belongs to this moment, else why not */
function keptMismatch(k: KeptEnd, now: EndNow, tickRate: number): string {
  if (!k || typeof k !== 'object' || !k.end) return 'none';
  if (k.room !== now.room) return 'room';
  if (now.phase !== 'ended') return 'phase';
  const age = now.at - k.at;
  if (!(age >= 0) || age > END_KEEP_MS) return 'expired';
  if (!now.score || !k.score || now.score[0] !== k.score[0] || now.score[1] !== k.score[1]) return 'game';
  const moved = (now.tick - k.tick) / tickRate;
  if (!(moved >= -SLACK_S) || moved > age / 1000 + SLACK_S) return 'game';
  return '';
}

/* the kept end if it is this moment's; the key is gone after either way */
export function takeEnd<E>(kv: KV | null, now: EndNow, tickRate: number): KeptEnd<E> | null {
  if (!kv) return null;
  let k: KeptEnd<E> | null = null;
  try {
    k = JSON.parse(kv.getItem(END_KEEP_KEY) ?? 'null') as KeptEnd<E> | null;
    kv.removeItem(END_KEEP_KEY);
  } catch {
    return null;
  }
  return k && keptMismatch(k as KeptEnd, now, tickRate) === '' ? k : null;
}
