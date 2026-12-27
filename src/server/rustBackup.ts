import type { HostHealth } from './hostPick';
import { RUST_KINDS_READY, RUST_LINES, rustMissing, rustProcWhy, type RustKind, type RustProc, type RustRoomsConf } from './rustRooms';
import { isId, roomContainers, type ContainerId } from './roomContainerPlaces';
import { PLACE_FRESH_MS } from './placeFresh';
import type { PlaceKind } from './roomPlace';
import { REGIONS, isRegion, regionPing, type Region } from './regions';

export const BACKUP_LINE_PORT: Readonly<Record<string, number>> = { ctf: 8890, duel: 8892, egg6: 8894, egg: 8900, boost: 8902, knock: 8904, ofm: 8906, mini: 8908, gravity: 8910 };
/* the lines a place offers only once its process for the line has answered, at any age: a line newer than some places'
   images (an image from before it has no process on the line's port), so World never wakes a place, or sends a page
   there, for that line on a guess. Gravity (TS-OFF stage 8: its pair, 8910, in the image from batch 9 on) */
export const BACKUP_LINE_HEARD: readonly string[] = ['gravity'];
/* the lines a place offers: those RUST_LINES names that have a port here */
export const backupLines = () => RUST_LINES.filter((l) => !!BACKUP_LINE_PORT[l]);
export const backupLineOfPort = (port: number) => backupLines().find((l) => BACKUP_LINE_PORT[l] === port) ?? null;
export const backupHostId = (id: ContainerId) => `rc-${id}`;
export const backupPlaceOfHost = (host: unknown): ContainerId | null => {
  const id = typeof host === 'string' && host.startsWith('rc-') ? host.slice(3) : null;
  return isId(id) ? id : null;
};
const backupUrl = (id: ContainerId) => `/rc/${id}`;
/* a room's address World answers (rustRooms.ts rustProcBase of a backup process): /rc/<place>/p/<port> */
const BACKUP_PATH = /^\/rc\/([a-z-]{2,12})\/p\/(\d{4,5})$/;
export function backupPathOf(s: unknown): { id: ContainerId; port: number } | null {
  const m = typeof s === 'string' ? BACKUP_PATH.exec(s) : null;
  if (!m || !isId(m[1])) return null;
  const port = Number(m[2]);
  return backupLineOfPort(port) ? { id: m[1], port } : null;
}
export function backupProcOfPath(s: unknown): { host: string; port: number } | null {
  const b = backupPathOf(s);
  return b ? { host: backupHostId(b.id), port: b.port } : null;
}
export const backupProcSelf = (p: Pick<RustProc, 'id' | 'port' | 'line' | 'backup'>): boolean => {
  const place = p.backup ? backupPlaceOfHost(p.id) : null;
  return !!place && p.id === backupHostId(place) && BACKUP_LINE_PORT[p.line] === p.port;
};
/* that path as the page's socket address on the host it came to (ws for a local http page) */
export const backupWs = (path: string, url: URL) => `${url.protocol === 'http:' ? 'ws' : 'wss'}://${url.host}${path}`;

/* the places on (RUST_BACKUP), by region; none without the binding */
function backupPlaces(raw: string | undefined, bound: boolean): Record<string, ContainerId> {
  return bound ? roomContainers(raw) : {};
}

export function backupProcs(raw: string | undefined, bound: boolean): (RustProc & { region: Region })[] {
  const out: (RustProc & { region: Region })[] = [];
  for (const [region, id] of Object.entries(backupPlaces(raw, bound))) {
    if (!isRegion(region)) continue;
    for (const line of backupLines()) {
      const port = BACKUP_LINE_PORT[line];
      if (port) out.push({ url: backupUrl(id), port, id: backupHostId(id), line, backup: true, ops: `${id}-${line}`.slice(0, 16), region });
    }
  }
  return out;
}

/* RUST_ROOMS's setting with the places' processes added (its own processes, shares and kinds untouched); a setting of
   its own when RUST_ROOMS is unset (no share, no kind: nothing goes to Rust by RUST_ROOMS's paths) */
export function withBackup(c: RustRoomsConf | null, procs: readonly (RustProc & { region: Region })[]): RustRoomsConf | null {
  if (!procs.length) return c;
  const base: RustRoomsConf = c ?? { regions: {}, kinds: [], waiting: [] };
  const regions: RustRoomsConf['regions'] = { ...base.regions };
  for (const p of procs) {
    const r = regions[p.region] ?? { procs: [], share: {} };
    const { region: _r, ...proc } = p;
    regions[p.region] = { ...r, procs: [...r.procs.filter((x) => !(x.id === proc.id && x.port === proc.port)), proc] };
  }
  return { ...base, regions };
}

/* the page's say on a join back after it couldn't reach where it was sent (cf=1): cfrc=1 a place (Backup on Rust),
   cfrc=0 a Dedicated server; an older page says neither */
type NoBox = { nobox: boolean; cfrc: string | null };

export type BackupKind = RustKind;
export const backupKinds = (_rustRooms?: Pick<RustRoomsConf, 'kinds'> | null): readonly RustKind[] => RUST_KINDS_READY;
/* Quick Play's room kinds (roomPlace.ts) as a place takes them: a public room of a line it plays, a Duel and a
   mini-game among them; never a social room or a custom game by this path */
export const backupKindOf = (kind: PlaceKind): RustKind | null => (kind === 'public' || kind === 'ranked' || kind === 'mini' ? 'public' : null);

/* (mapOk: the asked map is one a Rust room of the line opens on, rustRooms.ts rustMapAsk, with BACKUP_MAP_ASK on; retry:
   the page named the place it could not reach and has not tried another yet, so World may send it to another place,
   leaving that one out: BACKUP_ELSEWHERE, shared/tsRoomOffLive.ts) */
export function backupMay(o: { kind: RustKind | null; line: string; wantMap: string; spec: boolean; kinds: readonly RustKind[]; label?: string; mapOk?: boolean; retry?: boolean } & NoBox): string | null {
  if (!o.kind) return `its kind (${o.label ?? '?'}) stays on the TypeScript Backup room`;
  if (!o.kinds.includes(o.kind)) return `RUST_ROOMS kinds does not name ${o.kind}`;
  if (!BACKUP_LINE_PORT[o.line] || !RUST_LINES.includes(o.line)) return `its line (${o.line}) is not one tb-rooms plays`;
  if (o.wantMap && !o.mapOk) return 'a map was asked for';
  if (o.spec) return 'it was a spectate-any join';
  /* (a page that couldn't reach a place tries another place it hasn't named, retry; one that couldn't reach a Dedicated
     server may try a place, on the site's own domain) */
  /* (an older page, which doesn't say which it could not reach: a place too, the one it was sent to may be its own) */
  if (o.nobox && o.cfrc === '1' && !o.retry) return 'the page could not reach its Backup place';
  return null;
}

export const BACKUP_AWAKE_MS = PLACE_FRESH_MS;
/* a place World placed a room on, or heard a room from, this recently is read every hostsTick; else not at all
   (asking keeps its object awake and costs a request: a sleeping place is asked only when a room may go there) */
export const BACKUP_ACTIVE_MS = 15 * 60_000;

export function backupChoose(p: RustProc, good: HostHealth | undefined, age: number, proto: number, sent: number, o: { keep?: number; feats?: readonly string[] } = {}): { boot: boolean } | { why: string } {
  if (good && age <= BACKUP_AWAKE_MS) {
    const why = rustProcWhy(good, p, proto, sent, o);
    return why ? { why } : { boot: false };
  }
  if (good) {
    if (good.proto !== proto) return { why: `its last answer was protocol ${good.proto ?? '?'}, not ${proto} (its image is older than this site)` };
    if (good.line ? good.line !== p.line : p.line !== 'ctf') return { why: `its last answer did not say it plays ${p.line}` };
    const missing = rustMissing(good);
    if (missing.length) return { why: `its last answer lacked ${missing.join(', ')}` };
    const lacks = (o.feats ?? []).filter((f) => !(good.feats ?? []).includes(f));
    if (lacks.length) return { why: `its build does not play ${lacks.join(', ')} yet` };
  } else if (o.feats?.length) return { why: 'its place has not answered since World started, so what it plays is not known' };
  else if (BACKUP_LINE_HEARD.includes(p.line)) return { why: `its place did not say it plays ${p.line} (an image from before the line has no process for it)` };
  return { boot: true };
}
export const BACKUP_FIRST_UP_MS = 6_000;

/* the regions whose places a room may try when its own can't take it (BACKUP_ELSEWHERE): its own first, then every
   other region with a place on, nearest first (regions.ts regionPing; a tie by REGIONS' order) */
export function backupOrder(region: Region, on: readonly string[]): Region[] {
  const others = REGIONS.filter((r) => r !== region && on.includes(r));
  return [region, ...others.sort((a, b) => regionPing(region, a) - regionPing(region, b) || REGIONS.indexOf(a) - REGIONS.indexOf(b))];
}
/* World not answering (the router, worker.ts /ws): a Quick Play join or a room by name goes straight to a Backup place
   (its region's, else the nearest on), the line's process: the room asked for (renamed for another region's place), or
   the line's own room there, pub-<region>-<line>-main, so the joins in that minute land together. null: no place on, or
   a line no place plays. The room reports to World once it answers again. */
export function worldDownPlace(raw: string | undefined, region: string, asked: string | null, queue: string): { path: string; room: string; region: Region } | null {
  if (!isRegion(region)) return null;
  const places = roomContainers(raw) as Partial<Record<string, ContainerId>>;
  const r = backupOrder(region, Object.keys(places)).find((x) => !!places[x]);
  if (!r) return null;
  const want = asked ? asked.split('-')[2] ?? '' : queue;
  const line = want === 'any' ? 'ctf' : want;
  const port = RUST_LINES.includes(line) ? BACKUP_LINE_PORT[line] : undefined;
  if (!port) return null;
  const room = asked ? (r === region ? asked : asked.replace(`pub-${region}-`, `pub-${r}-`)) : `pub-${r}-${line}-main`;
  return { path: `${backupUrl(places[r]!)}/p/${port}`, room, region: r };
}
/* the places a page says it could not reach (cfat: a place id, or a few joined by commas) */
export const backupSkips = (raw: string | null | undefined): ContainerId[] => (raw ?? '').split(',').slice(0, 7).filter((x): x is ContainerId => isId(x));
/* the place a region's Backup rooms go to, with that line's process (null: none on there) */
export function backupProcFor(c: RustRoomsConf | null, region: string, line: string): RustProc | null {
  if (!c || !isRegion(region)) return null;
  return (c.regions[region]?.procs ?? []).find((p) => p.backup && p.line === line && !p.drain) ?? null;
}
export const backupPlaceOf = (p: Pick<RustProc, 'id'>): ContainerId | null => backupPlaceOfHost(p.id);
