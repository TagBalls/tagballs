import { PLACE_BY_ID, PLACE_BY_MAP } from '../../shared/hangoutPlaces';
import { doorById, isHomeMap, type Door } from '../../shared/world';
import { KEY_DOWN, KEY_JUMP, KEY_LEFT, KEY_RIGHT, KEY_UP } from '../../shared/constants';
import type { MapDef } from '../../shared/map';

/* the places list, /room and the doors work on this map (with HANG_DOORS_LIVE) */
export const tripsFrom = (mapId: string | null | undefined, doorsLive: boolean): boolean => doorsLive && !!mapId && (!!PLACE_BY_MAP[mapId] || isHomeMap(mapId));

export function placeDoor(def: Pick<MapDef, 'id' | 'doors'> | null | undefined, id: string): Door | null {
  const to = PLACE_BY_ID[id];
  if (!def || !to) return null;
  const here = PLACE_BY_MAP[def.id];
  if (!here && !isHomeMap(def.id)) return doorById(def, id);
  return doorById(def, id) ?? { id, at: [0, 0], out: 'e', to: { map: to.map, door: here?.id ?? 'home' }, label: to.name };
}

/* the World request for a door here: the browser id on a place or a home (as Go), the room for a private world's
   doors (a place only), and from a home Public or Private as the Hangouts page last said, unless following the
   leader's copy (`with` decides then) */
export function doorBody(o: { map: string; door: string; withCode?: string; gid: string; room?: string; privLive: boolean; privPref: boolean }): Record<string, unknown> {
  const place = !!PLACE_BY_MAP[o.map], home = isHomeMap(o.map);
  const room = o.privLive && place ? o.room : undefined;
  return {
    map: o.map,
    door: o.door,
    ...(o.withCode ? { with: o.withCode } : {}),
    ...(place || home ? { gid: o.gid } : {}),
    ...(room ? { room } : {}),
    ...(home && o.privLive && o.privPref && !o.withCode ? { private: true } : {}),
  };
}

/* The leader's walk seen by a member in the same room (lib/group.ts): the door to follow through into the leader's
   copy, or null. From your own place the leader may have gone anywhere by the places list: the same place by id. */
export function walkDoor(def: Pick<MapDef, 'id' | 'doors'> | null | undefined, w: { map: string; door: string }): Door | null {
  if (!def || w.map !== def.id) return null;
  return isHomeMap(def.id) ? placeDoor(def, w.door) ?? doorById(def, w.door) : doorById(def, w.door);
}

export function homeWalkOf(def: Pick<MapDef, 'id' | 'doors'> | null | undefined, w: { map: string; door: string; to?: string; home?: string }): string | null {
  if (!def || w.map !== def.id || w.door !== 'home' || w.to || !w.home) return null;
  return PLACE_BY_MAP[def.id] && doorById(def, 'home') ? w.home : null;
}

/* The player's own movement input, for a door's wait (shared/world.ts dwellStep `movedAt`): Play.tsx gives this the keys it
   gives the game, each frame and on each change (the touch stick's come in the same keys). A key still held counts as
   now, whether or not frames run (a page drawing no frames still sends key changes); a key let go counts until the
   moment it was let go. */
/* (the arrows, and Jump: a hop onto a ledge's door is the player's own doing too) */
const MOVE_KEYS = KEY_UP | KEY_DOWN | KEY_LEFT | KEY_RIGHT | KEY_JUMP;
let movedAt = -Infinity, moveHeld = false;
export function noteMoveKeys(keys: number, now: number) {
  const held = (keys & MOVE_KEYS) !== 0;
  if (held || moveHeld) movedAt = now;
  moveHeld = held;
}
/* when the player last moved by their own keys (-Infinity: never); `now` while one is held */
export const lastMoveAt = (now: number): number => (moveHeld ? now : movedAt);

export const isUseKey = (code: string, item: readonly string[] | undefined): boolean => !!code && !code.startsWith('Mouse') && !!item?.includes(code);
/* the door's board while you stand on it: its name and the key, "Plaza · H"; no key bound (or only a mouse button):
   the name alone */
export function doorBoardText(label: string, standing: boolean, item: readonly string[] | undefined, keyName: (code: string) => string): string {
  const code = standing ? item?.find((c) => !c.startsWith('Mouse')) : undefined;
  return code ? `${label} · ${keyName(code)}` : label;
}
