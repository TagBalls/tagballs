import { CROSS_NEAR_MS, REGIONS, regionPing, type Pings, type Region } from './regions';

export type PlaceKind = 'public' | 'ranked' | 'mini' | 'social' | 'custom';
/* a mini-game takes a server only while it stays under this share of its limit */
const SPARE_SHARE = 0.5;

/* a public room's kind by its line */
export const kindOfQueue = (queue: string): PlaceKind => (queue === 'mini' ? 'mini' : queue === 'duel' ? 'ranked' : 'public');

/* how much of a server's limit a room of this kind may fill it to (0: never on a server) */
export function placeShare(kind: PlaceKind): number {
  return kind === 'public' || kind === 'ranked' || kind === 'custom' ? 1 : kind === 'mini' ? SPARE_SHARE : 0;
}

/* a custom game leaves a server's last rooms to public competitive games: it fits only while the server has more than
   this many rooms free (a server of 8 takes up to 6 custom games; one of 2 or fewer takes none) */
export const CUSTOM_KEEP = 2;
export const placeKeep = (kind: PlaceKind) => (kind === 'custom' ? CUSTOM_KEEP : 0);

/* a player's home or a shared Hangout room (kind "hang"): on a Dedicated server only while MORE than this share of the
   server's room limit (its /healthz `max`) is free, else Backup, so homes never crowd games */
const HANG_FREE_SHARE = 0.5;
/* why a hang room may not take a server with `rooms` in use (plus those sent since its answer) of `max`, or null; a
   server that reports no limit takes none (the rule can't be checked: Backup) */
export function hangFullWhy(rooms: number, max: number | null, share = HANG_FREE_SHARE): string | null {
  if (max === null) return 'it reports no room limit (a home or Hangout room needs one)';
  return max - rooms > max * share ? null : `under ${Math.round((1 - share) * 100)}% of its rooms are free (homes and Hangout rooms take a server only above that)`;
}

/* where a custom game may go, in order: the host's region when it has a server, then the regions with one up to
   the "people nearby" limit (regions.ts CROSS_NEAR_MS, 90), nearest first. The ping to a region is the page's
   measured one when it sent them (Find a game's, lib/regionPing.ts), else estimated by distance from the host's region
   (regions.ts regionPing); a measured home region over the limit is skipped too. */
function customOrder(home: string, boxRegions: readonly string[], pings?: Pings | null): Region[] {
  const have = new Set(boxRegions);
  const from = (REGIONS as readonly string[]).includes(home) ? (home as Region) : 'wnam';
  const ms = (r: Region) => pings?.[r] ?? (r === from ? 0 : regionPing(from, r));
  return REGIONS.filter((r) => have.has(r) && ms(r) <= CROSS_NEAR_MS).sort((a, b) => (a === from ? -1 : b === from ? 1 : ms(a) - ms(b)));
}

export function customOrderFor(home: string, boxRegions: readonly string[], pings: Pings | null | undefined, pickedOnly: boolean): Region[] {
  if (!pickedOnly) return customOrder(home, boxRegions, pings);
  return (REGIONS as readonly string[]).includes(home) && boxRegions.includes(home) ? [home as Region] : [];
}

/* a private room's setup (worker.ts room_configs): may it go to a server? Only a custom game, cup match or scrim the
   host didn't put on Cloud */
export function customOnServer(cfg: { playtest?: unknown; endless?: unknown; hangout?: unknown; challenge?: unknown; runs?: string | null }): boolean {
  return !cfg.playtest && !cfg.endless && !cfg.hangout && !cfg.challenge && cfg.runs !== 'cloud';
}

export const CONFIG_KEEP_MS = 864e5;
/* the codes of the rooms World holds: a custom room's id is its code, and an unlisted one's entry (a place, a game
   not in the list) has no code of its own (worker.ts report), so both are read */
export const liveCodes = (rooms: readonly { id: string; code?: string | null }[]) => new Set(rooms.flatMap((e) => (e.code ? [e.id, e.code] : [e.id])));
export function configsToDrop(rows: readonly { code: string; created: number }[], live: ReadonlySet<string>, now: number, warm: boolean): string[] {
  if (!warm) return [];
  return rows.filter((r) => r.created < now - CONFIG_KEEP_MS && !live.has(r.code)).map((r) => r.code);
}
