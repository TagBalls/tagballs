/* Leaderboard rewards: when a day, week or month ends (UTC), the top of the points board is paid once
 (src/server/leaderAwards.ts). The top 3 each get that period's flair, the top 10 get XP. Shared so the Leaders page
 shows the same numbers the server pays. */

export type AwardPeriod = 'day' | 'week' | 'month';
export const AWARD_PERIODS: AwardPeriod[] = ['day', 'week', 'month'];

/* XP by place, #1 first. A game is worth about 100 XP, so a day's #1 is a few games and a month's #1 is a lot of them. */
export const AWARD_XP: Record<AwardPeriod, number[]> = {
  day: [300, 220, 160, 100, 90, 80, 70, 60, 50, 40],
  week: [1200, 900, 700, 450, 400, 350, 300, 250, 200, 150],
  month: [4000, 3000, 2200, 1500, 1300, 1100, 900, 800, 700, 600],
};
export const AWARD_PLACES = 10;

const WORD: Record<AwardPeriod, string> = { day: 'daily', week: 'weekly', month: 'monthly' };
/* the flair for places 1 to 3 (none below) */
export const awardFlair = (period: AwardPeriod, rank: number) => (rank >= 1 && rank <= 3 ? `${WORD[period]}-${rank}` : null);

const DAY = 864e5;
/* When the period holding t started: the UTC day, the week from Monday 00:00 UTC, the calendar month. */
export function periodStart(period: AwardPeriod, t: number) {
  if (period === 'day') return Math.floor(t / DAY) * DAY;
  if (period === 'week') {
    /* day 0 (Jan 1 1970) was a Thursday, so Monday is 3 days before it */
    const d = Math.floor(t / DAY);
    return (d - ((d + 3) % 7)) * DAY;
  }
  const x = new Date(t);
  return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1);
}
/* the start of the next period and of the one before */
export function periodEnd(period: AwardPeriod, start: number) {
  if (period === 'day') return start + DAY;
  if (period === 'week') return start + 7 * DAY;
  const x = new Date(start);
  return Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 1);
}
export function periodBefore(period: AwardPeriod, start: number) {
  if (period === 'day') return start - DAY;
  if (period === 'week') return start - 7 * DAY;
  const x = new Date(start);
  return Date.UTC(x.getUTCFullYear(), x.getUTCMonth() - 1, 1);
}
