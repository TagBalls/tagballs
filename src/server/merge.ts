/* Bot games gather (shared/findGameLive.ts FIND_MERGE_MIN): which public rooms to pull together. A bot game is a public
   room in a team line (not a duel, not a custom game) with people in it, at most FIND_BOT_GAME_MAX of them, and more
   bots than people, not at its end screen. With public rooms people only (NO_BOTS_ON) it's a solo game: the same, bots
   aside (a takeover is someone who left), unless its people voted bots on (more bots than people: they chose them). Per region and line, when two or more bot games hold FIND_MERGE_MIN people
   or more between them, they're gathered: the plan names them, and the caller makes one fresh room and tells each of
   them to move its people there (room.ts moveTo: a 10 s notice, Stay here keeps you). A room gathered lately isn't
   gathered again for MERGE_REST_MS. World runs it on the rooms' reports, the Node server on a timer. */
import { CROSS_REGION_LIVE, FIND_BOT_GAME_MAX, FIND_MERGE_MIN, FIND_ON, NO_BOTS_ON } from '../shared/findGameLive';
import { CROSS_MAX_MS, isRegion, regionPing } from './regions';
import { lineOf } from '../shared/maps/queues';

interface MergeRoom {
  id: string;
  region: string;
  queue: string;
  humans: number;
  bots: number;
  phase: string;
  custom: boolean;
  /* someone in it chose their region (host.ts connect): never gathered across regions */
  pinned?: boolean;
}
export const MERGE_REST_MS = 90_000;
const SOLO = new Set(['duel', 'ofm']);

export function planMerge(rooms: readonly MergeRoom[], rested: (id: string) => boolean = () => false, min = FIND_MERGE_MIN): { region: string; queue: string; rooms: string[]; humans: number }[] {
  if (!FIND_ON) return [];
  const groups = new Map<string, MergeRoom[]>();
  for (const r of rooms) {
    if (r.custom || SOLO.has(r.queue) || r.phase === 'ended' || r.humans < 1 || r.humans > FIND_BOT_GAME_MAX || (NO_BOTS_ON ? r.bots > r.humans : r.bots <= r.humans) || rested(r.id)) continue;
    /* (by line: a folded line's rooms gather with its own, shared/maps lineOf) */
    const k = `${r.region}|${lineOf(r.queue)}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const out: { region: string; queue: string; rooms: string[]; humans: number }[] = [];
  const left: MergeRoom[] = [];
  for (const [k, list] of groups) {
    const humans = list.reduce((t, r) => t + r.humans, 0);
    if (list.length < 2 || humans < min) {
      left.push(...list);
      continue;
    }
    const [region, queue] = k.split('|');
    out.push({ region, queue, rooms: list.map((r) => r.id), humans });
  }
  if (CROSS_REGION_LIVE) {
    const byQueue = new Map<string, MergeRoom[]>();
    for (const r of left) if (isRegion(r.region) && !r.pinned) byQueue.set(lineOf(r.queue), [...(byQueue.get(lineOf(r.queue)) ?? []), r]);
    for (const [queue, list] of byQueue) {
      let rest = list;
      for (;;) {
        const per = new Map<string, number>();
        for (const r of rest) per.set(r.region, (per.get(r.region) ?? 0) + r.humans);
        const anchors = [...per.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        let made = false;
        for (const [anchor] of anchors) {
          const take = rest.filter((r) => regionPing(anchor as never, r.region as never) <= CROSS_MAX_MS);
          const humans = take.reduce((t, r) => t + r.humans, 0);
          if (take.length < 2 || humans < min) continue;
          out.push({ region: anchor, queue, rooms: take.map((r) => r.id), humans });
          rest = rest.filter((r) => !take.includes(r));
          made = true;
          break;
        }
        if (!made) break;
      }
    }
  }
  return out;
}
