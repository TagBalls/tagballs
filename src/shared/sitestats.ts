/* GET /api/stats (src/server/sitestats.ts): public site numbers for the Home page. Real counts, never padded. */
export interface SiteStats {
  /* accounts */
  registered: number;
  /* on the site right now (the same count as /api/online), and how many of them are in games */
  online: number;
  inGames: number;
  /* finished games in the last 24 hours and 7 days, and caps scored in the last 24 hours */
  gamesDay: number;
  gamesWeek: number;
  capsDay: number;
  /* average people playing per game over 7 days (one decimal); null with no games */
  playersPerGame: number | null;
  /* maps to play: built-in ones on the Maps page plus published ones */
  maps: { builtin: number; published: number; total: number };
  /* when the stored numbers were counted (ms) */
  at: number;
}
