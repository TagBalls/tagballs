import { blockedText } from './wordfilter';
import { LINK_AGE_MS, hasLink } from '../shared/chatRules';
import { KID_MSG } from '../shared/age';
import { BANNED_MSG, MUTED_MSG } from '../shared/social';

export interface Poster {
  id: number;
  /* when the account was made (ms) */
  created: number;
  mutedUntil: number;
  bannedUntil: number;
  /* under 13 (privacy.ts isKid) */
  kid: boolean;
  staff?: boolean;
}

interface Refusal {
  status: number;
  error: string;
}

interface Pace {
  gapMs: number;
  perHour: number;
  newPerHour: number;
}

export const isNewAccount = (p: Pick<Poster, 'created'>, now = Date.now()) => now - p.created < LINK_AGE_MS;

/* may this account post at all right now (before any text) */
export function posterRefusal(p: Poster, now = Date.now()): Refusal | null {
  if (p.kid) return { status: 403, error: KID_MSG.chat };
  if (p.bannedUntil > now) return { status: 403, error: BANNED_MSG };
  if (p.mutedUntil > now) return { status: 403, error: MUTED_MSG };
  return null;
}

/* this text from this account: null, or why not. `text` is already cleaned (shared/postText.ts) */
export function textRefusal(p: Poster, text: string, max: number, now = Date.now()): Refusal | null {
  const who = posterRefusal(p, now);
  if (who) return who;
  if (!text) return { status: 400, error: 'Write something first.' };
  if (text.length > max) return { status: 400, error: `Up to ${max.toLocaleString('en-US')} characters.` };
  if (blockedText(text)) return { status: 400, error: 'That can’t be posted.' };
  if (!p.staff && isNewAccount(p, now) && hasLink(text)) return { status: 400, error: 'New accounts can’t post links yet.' };
  return null;
}

/* the pace, from the author's last post time and posts in the last hour (both read from the feature's table) */
export function paceRefusal(p: Poster, lastAt: number, inHour: number, pace: Pace, now = Date.now()): Refusal | null {
  if (now - lastAt < pace.gapMs) return { status: 429, error: `One post every ${Math.round(pace.gapMs / 1000)} seconds.` };
  if (p.staff) return null;
  const cap = isNewAccount(p, now) ? pace.newPerHour : pace.perHour;
  if (inHour >= cap) return { status: 429, error: isNewAccount(p, now) ? `New accounts can post ${cap} times an hour. Try again later.` : 'That’s a lot of posts this hour. Try again later.' };
  return null;
}

/* a report's reason: one short line */
export const cleanReason = (v: unknown) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);

/* an idempotency key from the page (a random string per send), or null */
export const cleanKey = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(v) ? v : null);
