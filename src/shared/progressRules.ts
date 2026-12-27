
export const RESTED = { sessionMs: 90 * 60_000, gapMs: 20 * 60_000, everyMs: 4 * 3600_000, xp: 0.25, credits: 0.5, maxXp: 25, maxCredits: 10 };

const XP_CAP = { cap: 10, ret: 20, tag: 40 } as const;
const XP_RATE = { cap: [3, 1], ret: [5, 3], tag: [10, 6] } as const;
/* a game's counted caps, returns and tags for `mins` minutes of active play, and the line's label ("Caps × 25 (4
   count)" when cut) */
export function xpEvents(s: { captures: number; returns: number; tags: number }, mins: number) {
  const most = (k: 'cap' | 'ret' | 'tag') => Math.min(XP_CAP[k], XP_RATE[k][0] + Math.floor(XP_RATE[k][1] * Math.max(0, mins)));
  const c = { caps: Math.min(s.captures, most('cap')), rets: Math.min(s.returns, most('ret')), tags: Math.min(s.tags, most('tag')) };
  const label = (k: string, n: number, m: number) => `${k} × ${n}${n > m ? ` (${m} count)` : ''}`;
  return { ...c, capsLabel: label('Caps', s.captures, c.caps), retsLabel: label('Returns', s.returns, c.rets), tagsLabel: label('Tags', s.tags, c.tags) };
}

export const QP_XP = { alone: 0.1, unranked: 0.2 } as const;
