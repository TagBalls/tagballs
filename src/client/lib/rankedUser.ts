/* GET /api/ranked/user?id= for the profile's ranked section: its tile (ui/rankedPanel.tsx RankedTile) and its season
   card (ui/seasonChart.tsx RankedSeasonCard) load apart and draw from the same answer, so the second to ask within a
   few seconds gets the first one's (one request a profile view). A failed read is forgotten. */
import { api } from './api';

const KEEP_MS = 5000;
const kept = new Map<number, { at: number; p: Promise<unknown> }>();
export function rankedUser<T>(userId: number): Promise<T> {
  const k = kept.get(userId), now = Date.now();
  if (k && now - k.at < KEEP_MS) return k.p as Promise<T>;
  const p = api<T>(`/ranked/user?id=${userId}`);
  kept.set(userId, { at: now, p });
  p.catch(() => kept.get(userId)?.p === p && kept.delete(userId));
  if (kept.size > 20) for (const [id, v] of kept) if (now - v.at >= KEEP_MS) kept.delete(id);
  return p;
}
