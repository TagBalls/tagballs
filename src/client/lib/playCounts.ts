import { lineOf } from '../../shared/maps/queues';
import type { WaitView } from '../../shared/waiting';
import { fmtCount } from '../../shared/compactCount';

export interface PlayRoom { custom: boolean; region: string; humans: number; bots?: number; queue?: string; homeMode?: string; rankedLock?: boolean }
export interface LineCount { playing: number | null; inLine: number | null }
interface PlayCounts { casual: LineCount; ranked: LineCount; by: Record<string, { casual: LineCount; ranked: LineCount }> }

const isCasual = (r: PlayRoom) => !r.custom && !r.rankedLock && lineOf(r.homeMode ?? r.queue ?? '') === 'ctf';
const sum = (rooms: readonly PlayRoom[], ok: (r: PlayRoom) => boolean) => rooms.reduce((n, r) => n + (ok(r) ? Math.max(0, r.humans) : 0), 0);

export function playCounts(rooms: readonly PlayRoom[] | null | undefined, wait: Pick<WaitView, 'looking' | 'rs' | 'counts'> | null | undefined, regions: readonly string[]): PlayCounts {
  const rs = wait?.rs;
  const look = wait?.looking;
  const casualLine = !wait ? null : look ? look.all : (wait.counts?.any ?? 0) + (wait.counts?.ctf ?? 0) + (wait.counts?.nf ?? 0);
  const rankedLine = !wait ? null : rs ? Object.values(rs).reduce((n, x) => n + (x.n ?? 0), 0) : 0;
  const by: PlayCounts['by'] = {};
  for (const g of regions) {
    const here = rooms?.filter((r) => r.region === g);
    by[g] = {
      casual: { playing: here ? sum(here, isCasual) : null, inLine: !wait ? null : look ? look.by[g] ?? 0 : null },
      ranked: { playing: here ? sum(here, (r) => !r.custom && !!r.rankedLock) : null, inLine: !wait ? null : rs ? rs[g]?.n ?? 0 : 0 },
    };
  }
  return {
    casual: { playing: rooms ? sum(rooms, isCasual) : null, inLine: casualLine },
    ranked: { playing: rooms ? sum(rooms, (r) => !r.custom && !!r.rankedLock) : null, inLine: rankedLine },
    by,
  };
}

/* the games people are playing (Watch's count): at least one person on a team; null until the list is known */
export const liveGames = (rooms: readonly PlayRoom[] | null | undefined): number | null => (rooms ? rooms.filter((r) => r.humans > 0).length : null);
/* a listed game with bots playing and no person on a team ("Bots only" in Happening now) */
export const botsOnly = (r: Pick<PlayRoom, 'humans' | 'bots'>) => r.humans <= 0 && (r.bots ?? 0) > 0;
export function onlyYou(c: Pick<PlayCounts, 'casual' | 'ranked'>, me: number): boolean {
  const all = [c.casual.playing, c.casual.inLine, c.ranked.playing, c.ranked.inLine];
  return all.every((n) => n !== null) && !c.casual.playing && !c.ranked.playing && (c.casual.inLine ?? 0) + (c.ranked.inLine ?? 0) <= me;
}

/* the card's live line: "12 playing · 3 in line", "Nobody playing yet" when both are 0, null until both are known */
export function countLine(c: LineCount): string | null {
  if (c.playing === null || c.inLine === null) return null;
  if (!c.playing && !c.inLine) return 'Nobody playing yet';
  return `${fmtCount(c.playing)} playing · ${fmtCount(c.inLine)} in line`;
}
/* a wait so far, "0:12", "3:05" */
export const waitClock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
