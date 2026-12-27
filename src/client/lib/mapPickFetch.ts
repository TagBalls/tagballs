/* Pick for me (lib/mapPick.ts pickForMe): the mode's maps in the server's Top rated order, one page of 48 (GET
   /api/maps?sort=top&mode=…: the indexed order, map_rank.top then games played), and, only when none of them has a
   vote or a game, the mode's Quick Play rotation (sort=rotation). Two small requests at most a press, each answer kept
   for the visit; the maps offered already are kept per mode so each press offers another. */
import { api } from './api';
import { hasNumbers, pickForMe, type PickCard, type PickMode } from './mapPick';

const pages = new Map<string, Promise<PickCard[]>>();
const page = (q: string) => {
  let p = pages.get(q);
  if (!p) {
    p = api<{ maps: PickCard[] }>(`/maps?${q}`).then((r) => r.maps, (e) => (pages.delete(q), Promise.reject(e)));
    pages.set(q, p);
  }
  return p;
};
const offered = new Map<string, string[]>();
export async function pickForMeNow(mode: PickMode | null, people: number, current?: string): Promise<{ id: string; name: string } | null> {
  const m = mode ? `&mode=${mode}` : '';
  const cards = await page(`limit=48&sort=top${m}`);
  const rotation = hasNumbers(cards) ? [] : await page(`limit=48&sort=rotation${m}`).catch(() => []);
  const k = mode ?? '';
  const skip = offered.get(k) ?? [];
  const p = pickForMe({ cards, rotation, mode, people, current, skip });
  if (p) offered.set(k, [...skip, p.id].slice(-5));
  return p;
}
