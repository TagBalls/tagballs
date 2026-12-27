/* Recently played (server/recentPlays.ts, ui/recentPlays.tsx): one of an account's last games. */
export const RECENT_MAX = 30;

export interface RecentPlay {
  id: number;
  /* when it ended (ms) */
  at: number;
  mapId: string;
  mapName: string;
  /* the map's mode, 'mini:<id>', 'party:<id>' or 'endless' */
  mode: string;
  /* 'w' 'l' 'd', 'p<n>' a place, 'e<n>' Endless maps cleared, '' none */
  result: string;
  /* the saved game (its match page /m/<id>) */
  game?: number;
  ticks: number;
  xp: number;
}
