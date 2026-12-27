
export type WaitPick = 'watch' | 'mini' | 'bots';
const WAIT_ORDER_DEFAULT: readonly WaitPick[] = ['watch', 'mini', 'bots'];
/* off until a player switches it on (Joiner settings), or picked it as their one item before the order existed */
const WAIT_OFF_DEFAULT: readonly WaitPick[] = ['mini'];
export const WAIT_LABEL_OF: Record<WaitPick, string> = { watch: 'Spectate a game', mini: 'Play a mini-game', bots: 'Play with bots' };
const isPick = (x: unknown): x is WaitPick => x === 'watch' || x === 'mini' || x === 'bots';

interface WaitPrefs { waitOrder?: unknown; waitOff?: unknown; waitMini?: boolean; waitWatch?: boolean }

/* the order (all three, each once) and the ones switched off (never all three) */
export function waitOrderOf(s: WaitPrefs): { order: WaitPick[]; off: WaitPick[] } {
  let first: WaitPick[] = Array.isArray(s.waitOrder) ? s.waitOrder.filter(isPick) : [];
  /* (an old single pick: first, the default order after it) */
  if (!first.length) first = s.waitMini ? ['mini'] : s.waitWatch ? ['watch'] : [];
  const order = [...new Set([...first, ...WAIT_ORDER_DEFAULT])];
  /* (no list saved: the default off set, but not what an old single pick chose) */
  let off = Array.isArray(s.waitOff) ? [...new Set(s.waitOff.filter(isPick))] : WAIT_OFF_DEFAULT.filter((p) => !first.includes(p));
  if (off.length >= order.length) off = off.filter((p) => p !== 'bots');
  return { order, off };
}
/* the Settings patch for a new order and off set (the old single-pick keys cleared, the order says it all now) */
export function waitOrderPatch(order: readonly WaitPick[], off: readonly WaitPick[]) {
  const { order: o, off: f } = waitOrderOf({ waitOrder: [...order], waitOff: [...off] });
  return { waitOrder: o, waitOff: f, waitMini: false, waitWatch: false };
}
/* the prefs for one item asked for now (the panel's "... instead", lib/joiner.ts whilePath): it alone, on whatever the
   saved list says (a mini-game switched off still goes when asked), bots behind it */
export const onlyPick = (pick: WaitPick): WaitPrefs => ({ waitOrder: [pick], waitOff: WAIT_ORDER_DEFAULT.filter((p) => p !== pick && p !== 'bots') });
/* the first item tried (the Server chip shows it when it isn't the default's) */
export const waitFirst = (s: WaitPrefs): WaitPick => {
  const { order, off } = waitOrderOf(s);
  return order.find((p) => !off.includes(p)) ?? 'bots';
};

interface PlanRoom { id: string; custom: boolean; phase: string; humans: number; teamSize: number; queue: string; region: string; bots?: number }
/* a bot game: its people voted bots on (more bots than people; server/merge.ts reads it the same way) */
export const botGame = (r: Pick<PlanRoom, 'humans' | 'bots'>) => r.humans > 0 && (r.bots ?? 0) > r.humans;
/* the game to spectate: a live public game with people in a region you allow, the fullest; not a mini-game, Boostball
   or someone's bot game (a game to watch, not someone waiting) */
function spectateRoom<T extends PlanRoom>(rooms: readonly T[], fits: (region: string) => boolean): T | null {
  return rooms.filter((r) => !r.custom && r.queue !== 'boost' && r.queue !== 'mini' && r.humans > 0 && !botGame(r) && r.phase !== 'ended' && fits(r.region)).sort((a, b) => b.humans - a.humans)[0] ?? null;
}

/* The plan: the first item of the order that's on, not skipped (a spectate that was refused: spectators full), and
   available now. to: where to go (null: Play joins as usual, into a game with bots for the bots item). */
export function planWait(rooms: readonly PlanRoom[], prefs: WaitPrefs, o: { line: string; fits: (region: string) => boolean; skip?: readonly WaitPick[] }): { pick: WaitPick; to: string | null } {
  const { order, off } = waitOrderOf(prefs);
  const line = encodeURIComponent(o.line);
  for (const p of order) {
    if (off.includes(p) || o.skip?.includes(p)) continue;
    if (p === 'watch') {
      const r = spectateRoom(rooms, o.fits);
      if (r) return { pick: 'watch', to: `/watch?room=${encodeURIComponent(r.id)}&wait=${line}` };
      continue;
    }
    if (p === 'mini') return { pick: 'mini', to: `/play?mode=mini&wait=${line}` };
    return { pick: 'bots', to: null };
  }
  /* (nothing on the list works now: bots, the last resort) */
  return { pick: 'bots', to: null };
}
export const keepLooking = (line: string, o: { looking: boolean; inGame: boolean; mode?: string }) => o.looking && o.inGame && (o.mode === 'egg' ? line === 'egg' : ['any', 'ctf', 'nf'].includes(line));
/* ?lookskip=watch,mini on Play's address: items to skip this time (a refused spectate; "Play with bots instead") */
export const skipOf = (search: string): WaitPick[] => {
  const q = new URLSearchParams(search);
  const out = (q.get('lookskip') ?? '').split(',').filter(isPick);
  if (q.get('lookbots') === '1') out.push('watch', 'mini');
  return [...new Set(out)];
};
