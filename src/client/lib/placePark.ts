import type { GameClient } from '../game/client';
import type { HangPlace } from './hangBack';
import { TWO_SEATS_LIVE } from '../../shared/twoSeatsLive';
import { PLACE_BY_MAP } from '../../shared/hangoutPlaces';

const PARK_MAX_MS = 30 * 60_000;
interface Parked {
  c: GameClient;
  /* the place page's GameKeep key and address (/g/<code>) */
  key: string;
  href: string;
  /* the Hangouts place it is (its id for World's copy pick; '' for a home or someone's place) */
  place: HangPlace;
  at: number;
}
let parked: Parked | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
/* the parked place changed (parked, back, let go): ui/placeParkBar.tsx */
export const onParked = (f: () => void) => (subs.add(f), () => void subs.delete(f));

/* a ranked match under way for this page (lib/rankedLine.ts says so on every change of its state): no place is parked
   behind it, and one parked goes (ranked is alone, server/seatKinds.ts) */
let rankedPlay = false;
export function setRankedPlay(on: boolean) {
  rankedPlay = on;
  if (on && parked) dropParked();
}
export const rankedPlayOn = () => rankedPlay;

/* a client in a Hangout room (its mode as the room says) that may be parked */
export const isPlaceClient = (c: GameClient | null | undefined): boolean => TWO_SEATS_LIVE && !!c && !c.dead && !c.closed && !c.error && c.room?.mode === 'hang' && !c.inTab;

export function parkPlace(c: GameClient, key: string, href: string, place: HangPlace | null, now = Date.now()) {
  if (parked && parked.c !== c) dropParked();
  c.parked = true;
  c.offscreen = true;
  c.onHiddenMessage = null;
  c.send({ t: 'vis', hidden: true });
  /* (a home or someone's place is not one of the Hangouts places: its own room's name; a Hangouts place the page had not
     named yet, its map's place: room-13q, "Back to Hangout" for the Skate rink) */
  const byMap = place?.name ? undefined : PLACE_BY_MAP[c.mapDef?.id ?? ''];
  parked = { c, key, href, place: { id: place?.id || byMap?.id || '', name: place?.name || byMap?.name || c.room?.name || c.room?.mapName || '' }, at: now };
  clearTimeout(timer);
  const p = parked;
  timer = setTimeout(() => parked === p && dropParked(), PARK_MAX_MS);
  tell();
}
export const isParked = (c: GameClient | null | undefined): boolean => !!c && parked?.c === c;

/* the parked place as it is, no checks (a render's snapshot: ui/placeParkBar.tsx) */
export const parkedNow = (): Parked | null => parked;

/* the parked place while its client still holds the seat (a closed, kicked or idle-out one is let go here) */
export function parkedPlace(now = Date.now()): Parked | null {
  const p = parked;
  if (!p) return null;
  if (p.c.dead || p.c.closed || p.c.error || now - p.at > PARK_MAX_MS) {
    dropParked();
    return null;
  }
  return p;
}

export function resumeParked(key: string): boolean {
  const p = parked;
  if (!p || p.key !== key) return false;
  parked = null;
  clearTimeout(timer);
  p.c.quietEnd();
  tell();
  return true;
}

/* let the parked place go for good (its seat too: 'leave') */
export function dropParked() {
  const p = parked;
  parked = null;
  clearTimeout(timer);
  if (!p) return;
  if (!p.c.dead && !p.c.closed) p.c.abandon();
  p.c.destroy();
  tell();
}
