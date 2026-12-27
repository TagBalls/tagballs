/* A random id for this browser, so a guest counts once however many pages they open (presence, groups, the waiting
   line). Kept in localStorage; in memory when storage is off.

   COOKIELESS_LIVE (shared/privacyLive.ts): it's kept only once a guest uses something that needs it across pages
   (joining a game, a group, the waiting line or Endless: guestId()). Until then the online poll and the like use
   peekGuestId(): the kept one if there is one, else one in memory for this page, never written. */
import { COOKIELESS_LIVE } from '../../shared/privacyLive';

const GID_KEY = 'tagballs.gid';
const GID_RE = /^[A-Za-z0-9_-]{8,40}$/;
let memoryGid = '';
const fresh = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2, 14).padEnd(12, '0'));

function stored(): string | null {
  try {
    const id = localStorage.getItem(GID_KEY);
    return id && GID_RE.test(id) ? id : null;
  } catch {
    return null;
  }
}

/* the id, kept from now on (a guest joining something) */
export function guestId() {
  const have = stored();
  if (have) return have;
  /* the page's id so far becomes the kept one, so the poll and the join agree */
  memoryGid ||= fresh();
  try {
    localStorage.setItem(GID_KEY, memoryGid);
  } catch {
    /* storage off: memory only */
  }
  return memoryGid;
}

/* the id without keeping one (polls, looks): the kept one, else this page's */
export function peekGuestId() {
  if (!COOKIELESS_LIVE) return guestId();
  const have = stored();
  if (have) return have;
  memoryGid ||= fresh();
  return memoryGid;
}
