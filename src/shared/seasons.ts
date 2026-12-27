/* Seasons: ranked play and the statistics are counted by them. Example dates and names: the running game's calendar and
   what its seasons hold are not part of this copy. */
const SEASON_START = Date.UTC(2026, 0, 5);
const WEEK_MS = 7 * 864e5;
const SEASON_WEEKS = 10;
const SEASON_MS = SEASON_WEEKS * WEEK_MS;
/* season number -> days added to its end */
export type SeasonExtends = Record<number, number>;
export function seasonStart(n: number, ext: SeasonExtends = {}) {
  let at = SEASON_START + (n - 1) * SEASON_MS;
  for (const [k, days] of Object.entries(ext)) if (Number(k) < n) at += days * 864e5;
  return at;
}
export const seasonEnd = (n: number, ext: SeasonExtends = {}) => seasonStart(n + 1, ext);
export function seasonAt(now: number, ext: SeasonExtends = {}) {
  let n = Math.max(1, Math.floor((now - SEASON_START) / SEASON_MS) + 1);
  while (n > 1 && seasonStart(n, ext) > now) n--;
  while (seasonEnd(n, ext) <= now) n++;
  return n;
}
export const seasonLook = (n: number) => ({ n, name: `Season ${n}` });
