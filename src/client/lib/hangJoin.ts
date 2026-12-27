/* Into a Hangouts place: the Hangouts page's Go (pages/Hangouts.tsx) and "Back to <place>" after a game found from one
   (R8, lib/hangBack.ts). World picks the copy (POST /api/hangouts/<id>/join: a friend's, else the fullest with room, the
   shared-copy rule, server/world.ts hangoutJoin); `priv`: your private world's copy (HANG_PRIVATE_LIVE). */
import { api } from './api';
import { guestId } from './guestId';
import { getSettings } from './settings';
import { placeRegionBody } from './regionSet';
import { currentMe } from './me';
import { savedPrivate } from './hangMode';
import { LEFT_BEHIND_KEY } from '../../shared/hangPrivateLive';
import { clearHangBack, type HangPlace } from './hangBack';
import { leaveGameTo } from './waitLine';
import { doorHop } from './playWindow';
import { parkedPlace } from './placePark';

/* the copy's game page (/g/<code>); throws World's reason */
async function joinHangout(id: string, priv: boolean): Promise<string> {
  /* (this browser's id, the one the join sends too: World knows a guest's seat across a retry or a reload) */
  const r = await api<{ code: string; left?: string[] }>(`/hangouts/${encodeURIComponent(id)}/join`, { method: 'POST', body: { gid: guestId(), ...(priv ? { private: true } : {}), ...placeRegionBody(getSettings()) } });
  /* (the group's guests who stayed in public: one line in the next room, game/worldDoors.ts) */
  try {
    if (r.left?.length) sessionStorage.setItem(LEFT_BEHIND_KEY, r.left.slice(0, 12).join(', '));
  } catch {
    /* (storage off: no line) */
  }
  return `/g/${encodeURIComponent(r.code)}`;
}

/* Back to <place>: a copy of that place (public or private as the Hangouts page's pick), leaving the game page on purpose
   (its bye, as a found game's move); '' when in, else why not */
export async function goHangBack(p: HangPlace): Promise<string> {
  /* (still holding its seat, kept behind this game: straight back to that copy, lib/placePark.ts) */
  const pk = parkedPlace();
  if (pk) {
    clearHangBack();
    doorHop(true);
    leaveGameTo(pk.href);
    return '';
  }
  /* (a home or someone's place, its seat gone: World has no copy to pick) */
  if (!p.id) return 'Couldn’t get back in.';
  try {
    const to = await joinHangout(p.id, savedPrivate() && !!currentMe());
    clearHangBack();
    /* (from a game into a place: the move's own look, as a door, so the top bar stays away during the entry wait) */
    doorHop(true);
    leaveGameTo(to);
    return '';
  } catch (e) {
    return (e as Error).message || 'Couldn’t get in.';
  }
}
