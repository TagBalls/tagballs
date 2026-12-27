
export type MusicWhere = 'everywhere' | 'game' | 'site' | 'off';
export const MUSIC_WHERE_ORDER: readonly MusicWhere[] = ['everywhere', 'game', 'site', 'off'];
export const MUSIC_WHERE_LABEL: Record<MusicWhere, string> = { everywhere: 'Everywhere', game: 'Only in a game', site: 'Only on the site', off: 'Off' };

type MusicSwitches = { musicOn?: boolean; menuMusicOn?: boolean };

const gameOn = (s: MusicSwitches) => s.musicOn !== false;
const siteOn = (s: MusicSwitches) => s.menuMusicOn === true;
export const musicWhere = (s: MusicSwitches): MusicWhere => (gameOn(s) ? (siteOn(s) ? 'everywhere' : 'game') : siteOn(s) ? 'site' : 'off');

/* the switches for a choice */
export function musicWherePatch(w: MusicWhere): { musicOn: boolean; menuMusicOn: boolean } {
  if (w === 'everywhere') return { musicOn: true, menuMusicOn: true };
  if (w === 'game') return { musicOn: true, menuMusicOn: false };
  if (w === 'site') return { musicOn: false, menuMusicOn: true };
  return { musicOn: false, menuMusicOn: false };
}

/* does the site's track play (pages, lobbies, the end screen with Everywhere) */
export const menuMusicPlays = siteOn;
/* do games have music */
export const gameMusicPlays = gameOn;

/* what the music plays at a game's phase: its playlist from the countdown through overtime; the end screen keeps the
   game's music unless the site's track is on (Everywhere: the site's track, as before); the lobby is the site's */
export function musicModeFor(phase: string): 'game' | 'end' | 'lobby' {
  if (phase === 'countdown' || phase === 'playing' || phase === 'overtime') return 'game';
  if (phase === 'ended') return 'end';
  return 'lobby';
}
