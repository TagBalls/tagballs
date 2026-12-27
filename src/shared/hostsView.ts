import { DEDICATED_CITY, STATUS_REGION_LABEL } from './status';
import { RUNS_LABEL, dedicatedLine, regionRuns } from './roomRuns';
export interface HostRegionView {
  region: string;
  /* rooms its boxes run now, and the most they take (null: no limit set) */
  rooms: number;
  limit: number | null;
  /* a box of it answered lately */
  up: boolean;
  /* every box that answered is full or finishing its games */
  full: boolean;
}

export function hostLine(h: HostRegionView): string {
  if (!h.up) return 'down';
  if (h.full || (h.limit !== null && h.rooms >= h.limit)) return 'at capacity';
  return h.limit !== null ? `${h.rooms} of ${h.limit} games` : `${h.rooms} ${h.rooms === 1 ? 'game' : 'games'}`;
}

/* a listed game, as the public games list has it (protocol.ts RoomSummary) */
type ListedGame = { region: string; humans: number; runsOn?: string };

/* games on backup servers in a region, from World's public games list (custom games only when their host lists them):
   the ones with someone in them, and the people in them (bots are not people) */
function backupCounts(rooms: readonly ListedGame[], region: string): { games: number; playing: number } {
  const here = rooms.filter((r) => r.region === region && r.runsOn !== 'dedicated' && r.humans > 0);
  return { games: here.length, playing: here.reduce((n, r) => n + r.humans, 0) };
}
/* "2 games, 9 playing", "no games now" */
const backupLine = (c: { games: number; playing: number }) => (c.games ? `${c.games} ${c.games === 1 ? 'game' : 'games'}, ${c.playing} playing` : 'no games now');

interface ServerRow {
  region: string;
  line: string;
  backup: string | null;
  dedicated: boolean;
  up: boolean;
  starting?: { eta: number; booting: boolean };
}
type WakeView = { region: string; starting: boolean; booting?: boolean; eta: number };
export function serverRows(hosts: readonly HostRegionView[], rooms: readonly ListedGame[], wake: readonly WakeView[] = []): ServerRow[] {
  return Object.keys(STATUS_REGION_LABEL).map((region) => {
    const name = STATUS_REGION_LABEL[region];
    const h = hosts.find((x) => x.region === region);
    const c = backupCounts(rooms, region);
    const w = h ? undefined : wake.find((x) => x.region === region && x.starting);
    if (w) return { region, line: regionRuns(name, 'dedicated', DEDICATED_CITY[region]), backup: c.games ? `${RUNS_LABEL.cloud} · ${backupLine(c)}` : null, dedicated: true, up: true, starting: { eta: w.eta, booting: !!w.booting } };
    return h
      ? { region, line: dedicatedLine(name, hostLine(h), DEDICATED_CITY[region]), backup: c.games ? `${RUNS_LABEL.cloud} · ${backupLine(c)}` : null, dedicated: true, up: h.up }
      : { region, line: `${regionRuns(name, 'cloud')} · ${backupLine(c)}`, backup: null, dedicated: false, up: true };
  });
}

export function cleanHostViews(v: unknown): HostRegionView[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    const o = x as Partial<HostRegionView>;
    if (!o || typeof o.region !== 'string' || typeof o.rooms !== 'number') return [];
    return [{ region: o.region, rooms: Math.max(0, Math.round(o.rooms)), limit: typeof o.limit === 'number' ? Math.round(o.limit) : null, up: o.up === true, full: o.full === true }];
  });
}
