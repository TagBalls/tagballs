/* The waiting screen's rule, pure (lib/nearWait.ts; scripts/far-first-test.ts): no page imports here. */
import type { HostRegionView } from '../../shared/hostsView';
import type { RegionWake } from '../../shared/regionWake';

/* past this measured round trip to the nearest region with a server up, the waiting screen comes first (ms); under it
   the player plays there at once (US East and most of Europe on Los Angeles, about 65 and 145 ms) */
const NEAR_WAIT_MS = 150;

export interface NearWait {
  /* your region, whose server is starting, and about how many minutes it takes */
  home: string;
  eta: number;
  /* the nearest region with a server up now, and your measured round trip to it */
  far: string;
  farMs: number;
}

export function cleanWakes(v: unknown): RegionWake[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    const o = x as Partial<RegionWake>;
    return o && typeof o.region === 'string' && typeof o.eta === 'number' ? [{ region: o.region, starting: o.starting === true, booting: o.booting === true, eta: Math.max(1, Math.round(o.eta)) }] : [];
  });
}

/* the plan from what the page knows (pure: scripts/far-first-test.ts) */
export function nearWaitFor(o: { home: string | null; hosts: readonly HostRegionView[]; wake: readonly RegionWake[]; pings: Record<string, number> | null; bar?: number }): NearWait | null {
  const bar = o.bar ?? NEAR_WAIT_MS;
  if (!o.home || !o.pings) return null;
  if (o.hosts.some((h) => h.region === o.home && h.up && !h.full)) return null;
  const w = o.wake.find((x) => x.region === o.home);
  if (!w || !w.starting) return null;
  const ups = o.hosts.filter((h) => h.up && !h.full && typeof o.pings![h.region] === 'number').map((h) => [h.region, o.pings![h.region]] as const).sort((a, b) => a[1] - b[1]);
  /* (no server measured anywhere: the join decides, as before) */
  if (!ups.length || ups[0][1] <= bar) return null;
  return { home: o.home, eta: w.eta, far: ups[0][0], farMs: Math.round(ups[0][1]) };
}

export function farStarting(said: boolean, w: RegionWake): boolean {
  return !!w.booting || (said && w.starting);
}
/* the waiting screen shows only when POST /api/wake says a server starts for this caller; else the player plays on
   the farther server at once (null) */
export function wakeFor(v: unknown): RegionWake | null {
  const w = v ? cleanWakes([v])[0] : undefined;
  return w && (w.starting || w.booting) ? w : null;
}

/* the address of a far-seated player's next game on their region's server once it is ready (ui/farSeat.tsx FarLine,
   at the game's end): Quick Play pinned to that region for this one game (?region=, game/joinUrl.ts), any room but
   this one (?new=, as the end screen's New players), the same line (public room names carry it: pub-<region>-<line>-) */
export function farMoveUrl(roomId: string, home: string): string {
  const mode = roomId.startsWith('pub-') ? roomId.split('-')[2] : undefined;
  return `/play?region=${encodeURIComponent(home)}&new=${encodeURIComponent(roomId)}${mode && mode !== 'any' ? `&mode=${encodeURIComponent(mode)}` : ''}`;
}

/* the join wait's second line under "Starting a Backup Server" (game/joinWait.tsx): about how many minutes the room's
   region's Dedicated server needs, only while one is booting there (GET /api/hosts wake `booting`); else null */
export function dedicatedBootEta(wake: readonly RegionWake[], region: string | null): number | null {
  const w = region ? wake.find((x) => x.region === region) : undefined;
  return w?.booting ? w.eta : null;
}
