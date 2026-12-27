import { teamName, type Team } from './constants';

export const TEAM_PORTALS_LIVE = true;
export const TEAM_PORTALS = { on: TEAM_PORTALS_LIVE };

/* does this portal take a ball of `team`? (neutral: everyone) */
export const portalTakes = (f: { team?: number }, team: number) => !f.team || f.team === team;

/* the portal's name by its team: "Portal", "Red portal", ... */
export const portalName = (team: number | undefined) => (team === 1 || team === 2 || team === 3 || team === 4 ? `${teamName(team as Team)} portal` : 'Portal');

const TEAM_PORTALS_SINCE = Date.UTC(2026, 10, 14, 4);

interface TeamTiles { tiles: string[]; tileTeam?: Record<string, number> }
export function keepTeamPortals<T extends TeamTiles>(edit: T, original: TeamTiles, savedAt: number): T {
  if (savedAt >= TEAM_PORTALS_SINCE || !original.tileTeam) return edit;
  const add: Record<string, number> = {};
  for (const [k, team] of Object.entries(original.tileTeam)) {
    const [x, y] = k.split(',').map(Number);
    if (original.tiles[y]?.[x] === 'p' && edit.tiles[y]?.[x] === 'p' && !edit.tileTeam?.[k]) add[k] = team;
  }
  return Object.keys(add).length ? { ...edit, tileTeam: { ...edit.tileTeam, ...add } } : edit;
}
