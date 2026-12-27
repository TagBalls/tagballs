/* The server's clock, from the Date header of the API answers the page already gets (lib/api.ts), for what must be
   the same for everyone at once: the Store's picks of the week change on Monday 00:00 UTC by the server's clock, not a
   device's that is set wrong (lib/storePick.ts). A kept answer (the Worker's cache) carries an older Date, so the
   largest offset seen is the closest; a device within SKEW_MS of it is taken as right (the header counts whole
   seconds). No request of its own. */
const SKEW_MS = 120_000;
let best: number | null = null;

export function noteServerDate(date: string | null) {
  const t = date ? Date.parse(date) : NaN;
  if (!Number.isFinite(t)) return;
  const off = t - Date.now();
  if (best === null || off > best) best = off;
}

export const serverNow = () => Date.now() + (best !== null && Math.abs(best) > SKEW_MS ? best : 0);
