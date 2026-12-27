import { KID_MSG } from '../shared/age';
import { VOICE_AGE_MS, VOICE_MAX_LINKS, VOICE_MSG, cleanSignal, sdpSends, type GroupVoiceView, type RtcSignal, type VoicePeer } from '../shared/voice';

interface GvMember {
  id: number;
  userId: number | null;
  name: string;
  user?: string;
  seen: number;
}
interface GvUser {
  created: number;
  muted_until: number;
  /* an account under 13 (privacy.ts isKid): no group voice, as no game voice (server/voice.ts voiceRefusal) */
  kid?: boolean;
}

interface Seat {
  k: number;
  created: number;
  mutedUntil: number;
  /* the browser holds TURN relay servers and asks for relay only */
  r: boolean;
  /* their friends' account ids, when voice turned on (a public group connects friends directly) */
  friends: Set<number>;
  /* the accounts they blocked (voice turned on, then each poll): never linked, either way */
  blocks: Set<number>;
  inbox: { from: number; k: number; d: RtcSignal; at: number }[];
}

const seats = new WeakMap<object, Seat>();
const limits = new WeakMap<object, { toggles: number[]; renews: number[]; sig: number[] }>();
const limitsOf = (m: object) => {
  let l = limits.get(m);
  if (!l) limits.set(m, (l = { toggles: [], renews: [], sig: [] }));
  return l;
};
let nextK = 0;

/* a member not seen this long (the poll stopped: a closed tab) drops off the lists */
const STALE_MS = 25_000;
/* setup messages wait this long, this many per member */
const INBOX_MS = 30_000;
const INBOX_MAX = 40;
const TOGGLES = 8;
/* an "on" while already in voice: a page loading (a reload, the next page, another tab taking over) renews the
   session; it isn't a toggle, so a run of page loads never meets the toggle limit (each was a 403 and a console error
   once 8 loads came within a minute); renewals have a looser limit of their own */
const RENEWS = 30;
const TOGGLE_MS = 60_000;
const SIGNALS = 120;
const SIGNAL_MS = 10_000;

const over = (list: number[], max: number, ms: number, now: number) => {
  while (list.length && now - list[0] > ms) list.shift();
  if (list.length >= max) return true;
  list.push(now);
  return false;
};

export const inGroupVoice = (m: object) => seats.has(m);

function talks(s: Seat, now: number, listed: boolean) {
  return s.mutedUntil <= now && (!listed || now - s.created >= VOICE_AGE_MS);
}
function whyNot(s: Seat, now: number) {
  return s.mutedUntil > now ? VOICE_MSG.muted : VOICE_MSG.listenOnly;
}

/* on or off (r: the browser holds relay servers; friends and blocks: the account's): an error for the member, or null */
export function groupVoiceToggle(m: GvMember, on: boolean, user: GvUser | null, now = Date.now(), r?: unknown, friends: number[] = [], blocks: number[] = []): string | null {
  if (!user || m.userId === null) return VOICE_MSG.guest;
  if (on && user.kid) {
    seats.delete(m);
    return KID_MSG.voice;
  }
  const renew = on && seats.has(m);
  if (renew ? over(limitsOf(m).renews, RENEWS, TOGGLE_MS, now) : over(limitsOf(m).toggles, TOGGLES, TOGGLE_MS, now)) return VOICE_MSG.slow;
  if (!on) {
    seats.delete(m);
    return null;
  }
  seats.set(m, { k: ++nextK, created: user.created, mutedUntil: user.muted_until ?? 0, r: r === true, friends: new Set(friends), blocks: new Set(blocks), inbox: [] });
  return null;
}

/* the poll: the account's latest facts (a moderator's mute starts or ends, a block); blocks: undefined keeps the list */
export function groupVoiceFacts(m: GvMember, user: GvUser | null, blocks?: number[]) {
  const s = seats.get(m);
  if (!s) return;
  /* (an account marked under 13 while in voice leaves it at its next poll) */
  if (!user || user.kid) return void seats.delete(m);
  s.created = user.created;
  s.mutedUntil = user.muted_until ?? 0;
  if (blocks) s.blocks = new Set(blocks);
}

/* either blocked the other */
const apart = (a: GvMember, sa: Seat | undefined, b: GvMember, sb: Seat) => (b.userId !== null && !!sa?.blocks.has(b.userId)) || (a.userId !== null && sb.blocks.has(a.userId));

/* friends, each in the other's list */
const direct = (a: GvMember, sa: Seat | undefined, b: GvMember, sb: Seat) => a.userId !== null && b.userId !== null && !!sa?.friends.has(b.userId) && sb.friends.has(a.userId);

const live = (m: GvMember, now: number) => now - m.seen < STALE_MS && m.userId !== null;

/* the other members in voice (open: a public group, relays on both sides or no connection), and whether someone was
   cut off */
function peersOf(members: GvMember[], me: GvMember, now: number, listed: boolean, open: boolean) {
  const out: (VoicePeer & { name: string; user?: string })[] = [];
  const mine = seats.get(me);
  let fo = false;
  for (const o of members) {
    if (o === me || !live(o, now)) continue;
    const s = seats.get(o);
    if (!s || apart(me, mine, o, s)) continue;
    if (open && !direct(me, mine, o, s) && !(mine?.r && s.r)) {
      fo = true;
      continue;
    }
    out.push({ id: o.id, k: s.k, tx: talks(s, now, listed), name: o.name, ...(o.user ? { user: o.user } : {}) });
    if (out.length >= VOICE_MAX_LINKS) break;
  }
  return { peers: out, fo };
}

/* 'rtc': to a member in voice with that session; a listen-only sender can't offer audio; in a public group (open) only
   between relays, with relay candidates only */
export function groupVoiceRelay(members: GvMember[], me: GvMember, to: unknown, k: unknown, d: unknown, listed: boolean, now = Date.now(), open = true): boolean {
  const mine = seats.get(me);
  if (!mine) return false;
  const o = typeof to === 'number' ? members.find((x) => x.id === to) : undefined;
  if (!o || o === me || !live(o, now)) return false;
  const theirs = seats.get(o);
  if (!theirs || theirs.k !== k || apart(me, mine, o, theirs)) return false;
  const close = !open || direct(me, mine, o, theirs);
  if (!close && !(mine.r && theirs.r)) return false;
  const sig = cleanSignal(d, !close);
  if (!sig) return false;
  if (sig.sdp && !talks(mine, now, listed) && sdpSends(sig.sdp.sdp)) return false;
  if (over(limitsOf(me).sig, SIGNALS, SIGNAL_MS, now)) return false;
  theirs.inbox = theirs.inbox.filter((x) => now - x.at < INBOX_MS);
  if (theirs.inbox.length >= INBOX_MAX) theirs.inbox.shift();
  theirs.inbox.push({ from: me.id, k: mine.k, d: sig, at: now });
  return true;
}

/* this member's voice in the view (none when they aren't in voice); the waiting setup messages are handed over */
export function groupVoiceView(members: GvMember[], me: GvMember, listed: boolean, now = Date.now(), open = true): GroupVoiceView | undefined {
  const s = seats.get(me);
  if (!s) return undefined;
  const tx = talks(s, now, listed);
  const rtc = s.inbox.filter((x) => now - x.at < INBOX_MS).map(({ from, k, d }) => ({ from, k, d }));
  s.inbox = [];
  const { peers, fo } = peersOf(members, me, now, listed, open);
  return { k: s.k, tx, ...(tx ? {} : { why: whyNot(s, now) }), peers, ...(fo ? { fo: true as const } : {}), ...(rtc.length ? { rtc } : {}) };
}
