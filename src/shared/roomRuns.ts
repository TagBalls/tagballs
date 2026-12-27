export type RoomRuns = 'dedicated' | 'cloud';
export const RUNS_LABEL: Record<RoomRuns, string> = { dedicated: 'Dedicated Server', cloud: 'Backup Server' };
/* the short words, for a two-way toggle (a custom game's Server: Dedicated | Backup) and a tight spot */
export const RUNS_SHORT: Record<RoomRuns, string> = { dedicated: 'Dedicated', cloud: 'Backup' };
/* what Backup means, in one quiet line or a tooltip (the Server picker, a custom game's Server, the corner) */
export const BACKUP_NOTE = 'Backup Server: used when no Dedicated Server is free or near. Its clock can pause briefly.';
/* "US West · Los Angeles · Dedicated server", "Oceania · Backup server" (the region's label, its Dedicated server's city on a
   Dedicated game only, shared/status.ts DEDICATED_CITY, then where it runs when known). `short`: the short words, for
   the one spot they don't fit (the in-game corner on a phone) */
export const regionRuns = (region: string, runs: RoomRuns | null | undefined, city?: string | null, short = false) =>
  runs ? `${region}${runs === 'dedicated' && city ? ` · ${city}` : ''} · ${(short ? RUNS_SHORT : RUNS_LABEL)[runs]}` : region;
/* a region with our own servers and their capacity: "US West · Los Angeles · Dedicated server · 6 of 8 games" (shared/hostsView.ts hostLine) */
export const dedicatedLine = (region: string, capacity: string, city?: string | null) => `${regionRuns(region, 'dedicated', city)} · ${capacity}`;
/* where new games go while every server of a region is at capacity */
export const FULL_NOTE = 'At capacity: new games there run on a Backup Server.';
