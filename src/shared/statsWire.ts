/* The live scoreboard (server/room.ts sendStats, once a second) for a page that asked for changes only (shared/wireSizeLive.ts
   STATS_DIFF, `sd: 1` in its wire hello): {t:'statsd', o: the rows' ids in order, d: for each row that changed, its id
   then each changed cell as index and value}. A page keeps the rows it has and applies the changes; the first message
   to a socket carries every cell. 335 bytes a second for 8 players become about a hundred (most cells hold still; the
   seconds played and the ping move). */

/* the page's side: the rows after a change message */
export function statsApply(cur: Map<number, number[]>, o: number[], d: number[][]): Map<number, number[]> {
  const ch = new Map(d.map((c) => [c[0], c]));
  const out = new Map<number, number[]>();
  for (const id of o) {
    const row = (cur.get(id) ?? [id]).slice();
    const c = ch.get(id);
    if (c) for (let i = 1; i + 1 < c.length; i += 2) row[c[i]] = c[i + 1];
    out.set(id, row);
  }
  return out;
}

/* (`sp: 1` with `sd: 1`, shared/wireSizeLive.ts SECS_PAGE; bw-03) the seconds played counted by the page: {t:'statsp',
   o: the rows' ids only when they changed, d: as statsd's}. Each message, a row the page has gets its seconds played
   (cell SECS_CELL) moved by its step before the changes apply, so the room sends that cell only when it moved
   otherwise (a game's start or end, a carried-in count). The step: the cell's last move when that was 0 or 1, kept
   otherwise, 1 when none or for a full row (one whose change lists every cell from 1 to at least SECS_CELL). The
   room's side is server-rs/src/session.rs stats_diff_secs; statsSecs here is its mirror (tests). Lossless: the rows
   after each message are the room's. A room that doesn't know `sp` sends statsd (no prediction).
   `g` (scoreboard-01, a page that also says `sb`, so its rows can come seconds apart): the room's seconds since the
   rows it sent last, when not 1; the cell moves by step x g, and the step is learnt from a move of 0 or g (g 0: kept). */
const SECS_CELL = 14;
type SecsState = { step: Map<number, number>; o: number[] | null };
export const secsState = (): SecsState => ({ step: new Map(), o: null });
const secsFull = (c: number[]) => {
  const n = (c.length - 1) >> 1;
  if (n < SECS_CELL) return false;
  for (let j = 1; j <= n; j++) if (c[2 * j - 1] !== j) return false;
  return true;
};
const whole = (v: number | undefined) => (typeof v === 'number' && Number.isInteger(v) ? v : null);
/* the step after a row's change: from its old and new seconds played, g seconds apart */
function secsStep(st: SecsState, id: number, c: number[] | undefined, old: number | null, nw: number | null, g: number) {
  if (c && secsFull(c)) st.step.set(id, 1);
  else if (old !== null && nw !== null && g >= 1) {
    if (nw - old === 0) st.step.set(id, 0);
    else if (nw - old === g) st.step.set(id, 1);
  }
}
/* the page's side: the rows after a statsp message (its `o`, or the last one when it has none; its `g`, else 1) */
export function statsSecsApply(cur: Map<number, number[]>, st: SecsState, o: number[] | undefined, d: number[][], g = 1): Map<number, number[]> {
  if (o) st.o = o;
  const ids = st.o ?? [];
  const ch = new Map(d.map((c) => [c[0], c]));
  const out = new Map<number, number[]>();
  for (const id of ids) {
    const had = cur.get(id);
    const row = (had ?? [id]).slice();
    const old = had ? whole(had[SECS_CELL]) : null;
    if (old !== null) row[SECS_CELL] = old + (st.step.get(id) ?? 1) * g;
    const c = ch.get(id);
    if (c) for (let i = 1; i + 1 < c.length; i += 2) row[c[i]] = c[i + 1];
    secsStep(st, id, c, old, whole(row[SECS_CELL]), g);
    out.set(id, row);
  }
  for (const k of [...st.step.keys()]) if (!out.has(k)) st.step.delete(k);
  return out;
}
