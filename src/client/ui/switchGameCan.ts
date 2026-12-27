import { useSyncExternalStore } from 'react';
import type { GameClient } from '../game/client';
import type { GameState, RoomInfo } from '../../shared/protocol';
import { ADMIN_SET_LIVE } from '../../shared/adminSetLive';

function switchGameMay(r: RoomInfo | null | undefined, st: Pick<GameState, 'ranked' | 'endless'> | null | undefined, me: { host?: boolean; cohost?: boolean } | null | undefined, admin: boolean): boolean {
  if (!ADMIN_SET_LIVE || !r || r.sandbox || r.cup || r.scrim || st?.ranked || st?.endless) return false;
  if (r.private) return !!(me?.host || me?.cohost) || admin;
  return admin && !!r.sw;
}
export function canSwitchGame(client: GameClient | null | undefined): boolean {
  return !!client && switchGameMay(client.room, client.state, client.me, false);
}

let open = false;
const subs = new Set<() => void>();
export function openSwitch(on = true) {
  open = on;
  subs.forEach((f) => f());
}
const sub = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useSwitchOpen = () => useSyncExternalStore(sub, () => open);

export function switchCommand(text: string, client: GameClient): boolean {
  const m = /^\/switch(?:\s+(.*))?$/i.exec(text.trim());
  if (!m) return false;
  const may = canSwitchGame(client);
  const want = (m[1] ?? '').trim();
  if (may && !want) return openSwitch(), true;
  void import('./switchGame').then((x) => (may ? x.switchByName(client, want) : x.switchRefused(client)), () => {});
  return true;
}
