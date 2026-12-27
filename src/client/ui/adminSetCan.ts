import type { GameClient } from '../game/client';
import { ADMIN_SET_LIVE } from '../../shared/adminSetLive';

/* may this player set the game? (the room checks again) */
export function canAdminSet(client: GameClient | null | undefined) {
  const r = client?.room;
  if (!ADMIN_SET_LIVE || !client || !r || r.sandbox || r.cup || r.scrim) return false;
  if (r.private && (client.me?.host || client.me?.cohost)) return true;
  return undefined;
}
