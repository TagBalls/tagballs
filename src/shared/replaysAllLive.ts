
const DAY = 86_400_000;
/* how long a replay is kept, by kind (option B): casual and custom 30 days, ranked one season (13 weeks), a game a
   player kept a year. Nothing outlives KEEP_DAYS.kept; the bucket's lifecycle rule deletes anything past 400 days. */
const KEEP_DAYS = { casual: 30, ranked: 91, kept: 365 } as const;
export type ReplayKind = 'casual' | 'ranked';
export const keepUntil = (kind: ReplayKind, created: number) => created + KEEP_DAYS[kind] * DAY;
export const keptUntil = (at: number) => at + KEEP_DAYS.kept * DAY;
