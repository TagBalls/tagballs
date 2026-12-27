/* The public status page's data (GET /api/status; server/status.ts makes it, pages/Status.tsx shows it). How it's
   checked and when it pages:. */

export type StatusState = 'up' | 'slow' | 'down';
const STATE_RANK: Record<StatusState, number> = { up: 0, slow: 1, down: 2 };
export const worse = (a: StatusState, b: StatusState): StatusState => (STATE_RANK[a] >= STATE_RANK[b] ? a : b);
export const better = (a: StatusState, b: StatusState): StatusState => (STATE_RANK[a] <= STATE_RANK[b] ? a : b);

/* the rows: the site's own parts, then Cloud games by region, then each Dedicated server by region */
export type StatusGroup = 'site' | 'cloud' | 'dedicated';

/* each part's slow bound (an answer that took longer is Slow) and how long a probe waits (no answer by then: Down) */
export const STATUS_SLOW_MS = { http: 2000, ping: 3000, box: 1500 } as const;
export const STATUS_TIMEOUT_MS = { http: 10_000, ping: 10_000, box: 5000 } as const;

/* the bounds that page (server/status.ts alerts):
   - a part Down 2 minutes in a row (one failed minute shows in the strip only)
   - a Dedicated server's tick lateness p99 over BOX_TICK_P99_MS, or its event loop's delay p99 over BOX_ELD_P99_MS, or
     its memory guard tripped, 3 minutes in a row (the same minutes show it as Slow)
   - a region with players in public games and no Dedicated room free (every box down, full or finishing), 2 minutes
   - a deploy whose smoke check failed (scripts/deploy-safe.mjs reports it)
   - game TLS on a Dedicated server (its /healthz has `tls`: only a server switched on) not listening, or refusing new
     players, 2 minutes in a row (over a minute); a server switched off has no `tls` and never pages for it
   - a Dedicated server with READS_OVER connections past their read allowance at its last look,
     READS_CLOSED_MIN closed for it in a minute, or the machine's kernel TCP memory past its low mark: 3 minutes in a row
     (real pages are never past it; one abusive page is one connection)
   One alert when it starts and one "recovered" when it clears; the same alert for the same part waits until 30 minutes
   after the last one (dropped if it clears first). */
export const STATUS_ALERT = { downMin: 2, hotMin: 3, capMin: 2, repeatMs: 30 * 60_000, boxTickP99: 10, boxEldP99: 50, certDays: 14, tlsMin: 2, readsOver: 20, readsClosedMin: 10 } as const;

/* days kept (the strip's length), and minutes kept */
export const STATUS_DAYS = 90;
export const STATUS_MINUTES_KEPT_MS = 48 * 3_600_000;

export const STATUS_REGION_LABEL: Record<string, string> = { wnam: 'US West', enam: 'US East', weur: 'Europe', oc: 'Oceania', apac: 'Asia Pacific', sam: 'South America' };
export const DEDICATED_CITY: Record<string, string> = { wnam: 'Los Angeles', enam: 'New York', weur: 'Amsterdam', oc: 'Sydney' };
/* a region's place in that order, for sorting a list of regions to show (unknown ones last) */
export const regionRank = (r: string): number => {
  const i = Object.keys(STATUS_REGION_LABEL).indexOf(r);
  return i < 0 ? Infinity : i;
};

/* one day of a row: its worst state that day and the share of its checked minutes that weren't Down */
export interface StatusDay {
  /* the day, UTC, 'YYYY-MM-DD' */
  d: string;
  w: StatusState;
  /* uptime percent that day, 0 to 100 */
  pct: number;
  /* minutes checked */
  n: number;
}

export interface StatusPart {
  id: string;
  group: StatusGroup;
  /* its name on the page ("Matchmaking", "US West"); never an address */
  label: string;
  region?: string;
  /* null before its first check (the page says Collecting) */
  state: StatusState | null;
  /* when it took this state (epoch ms), null before its first check */
  since: number | null;
  /* oldest first; only days with checks */
  days: StatusDay[];
  /* uptime percent over those days, null before any */
  pct: number | null;
}

export interface StatusRegion {
  region: string;
  label: string;
  /* players in public games and live games listed, as the Games page counts them (its region chips; every listed game); null when matchmaking didn't answer that minute */
  players: number | null;
  games: number | null;
}

export interface StatusIncident {
  part: string;
  label: string;
  /* the worst it got */
  kind: 'down' | 'slow';
  start: number;
  /* null while it lasts */
  end: number | null;
}

export interface StatusData {
  now: number;
  /* the newest minute checked, and the first one ever (null before any) */
  checked: number | null;
  first: number | null;
  parts: StatusPart[];
  regions: StatusRegion[];
  incidents: StatusIncident[];
}

/* the plain line for an incident */
export function incidentLine(i: StatusIncident): string {
  const was = i.end === null ? 'is' : 'was';
  return `${i.label} ${was} ${i.kind === 'down' ? 'down' : 'slow'}`;
}

export const STATE_WORD: Record<StatusState, string> = { up: 'Up', slow: 'Slow', down: 'Down' };

/* the UTC day of a time */
export const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);

