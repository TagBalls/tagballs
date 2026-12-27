/* Free leaves left today (server/leaveLoss.ts, GET /api/leaves), for the in-game leave question (shared/leaveLoss.ts).
   Asked when leaving starts to count in a game, so the question can answer at once; null until it's known. */
import { api } from './api';

let left: number | null = null;
let asked = 0;
export const freeLeavesLeft = () => left;
export function refreshFreeLeaves() {
  if (Date.now() - asked < 5000) return;
  asked = Date.now();
  api<{ left: number }>('/leaves', { fresh: true })
    .then((r) => {
      if (typeof r?.left === 'number') left = r.left;
    })
    .catch(() => {});
}
