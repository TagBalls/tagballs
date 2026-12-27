/* Someone's social poll changed (a message, a friend request, a bell notification, a read, a block): tell whoever keeps
   the poll's change marks. On Cloudflare those live in the presence objects (presence.ts), which answer the combined
   poll without World until something changed, so World calls this at every write that changes what /api/social
   returns. On Node nothing listens: the poll always asks. A missed call only delays that player's badges until the
   next full refresh (PULSE_REFRESH_MS), never loses anything. */
let sink: ((uids: number[]) => void) | null = null;

export function setSocialSink(f: ((uids: number[]) => void) | null) {
  sink = f;
}

export function socialChanged(...uids: (number | null | undefined)[]) {
  if (!sink) return;
  const ids = uids.filter((u): u is number => Number.isInteger(u) && (u as number) > 0);
  if (ids.length) sink(ids);
}
