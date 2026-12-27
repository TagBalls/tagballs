
import { CHOICE_STORED_KEYS } from './privacyKeys';

export type Who = 'everyone' | 'friends' | 'nobody';
export type ChoiceKey = 'wallPosts' | 'wallSee' | 'giftsFrom' | 'giftsSee' | 'messagesFrom' | 'invitesFrom' | 'onlineWho';

const ALL: readonly Who[] = ['everyone', 'friends', 'nobody'];
export const CHOICE_KEYS: readonly ChoiceKey[] = ['wallPosts', 'wallSee', 'giftsFrom', 'giftsSee', 'messagesFrom', 'invitesFrom', 'onlineWho'];
/* the options that make sense for each */
export const CHOICE_OPTS: Readonly<Record<ChoiceKey, readonly Who[]>> = {
  wallPosts: ALL,
  wallSee: ALL,
  giftsFrom: ALL,
  giftsSee: ALL,
  messagesFrom: ['everyone', 'friends'],
  invitesFrom: ALL,
  onlineWho: ALL,
};
export const KID_FORCED: Readonly<Partial<Record<ChoiceKey, Who>>> = {
  wallPosts: 'nobody',
  wallSee: 'nobody',
  giftsSee: 'nobody',
  messagesFrom: 'nobody',
  onlineWho: 'nobody',
  /* the strictest an under-13 account can use: friends, who are only ever added by friend code (privacy.ts
     needsFriendCode), so no stranger's group, team or map name reaches their messages or bell */
  invitesFrom: 'friends',
};

const STRICT: readonly Who[] = ['nobody', 'friends', 'everyone'];
const DEFAULT: Readonly<Record<ChoiceKey, Who>> = { wallPosts: 'friends', wallSee: 'everyone', giftsFrom: 'everyone', giftsSee: 'everyone', messagesFrom: 'everyone', invitesFrom: 'everyone', onlineWho: 'everyone' };

/* The one reading of a stored spelling, shared by the JS here and the SQL the public lists use (server/privacyChoices.ts
   ONLINE_EVERYONE_SQL builds its trim set from WS_CHARS): a string with WS_CHARS trimmed from both ends and A-Z
   lowered, nothing else (SQLite's trim(x, chars) and lower() do exactly that; other whitespace or letters stay as they
   are on both sides). */
export const WS_CHARS = ' \t\n\r\f\v';
const WS_ENDS = /^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g;
const normWord = (v: string) => v.replace(WS_ENDS, '').replace(/[A-Z]/g, (c) => c.toLowerCase());
const stricter = (a: Who, b: Who): Who => (STRICT.indexOf(a) < STRICT.indexOf(b) ? a : b);

function readWho(v: unknown, key: ChoiceKey): Who {
  const opts = CHOICE_OPTS[key];
  if (typeof v !== 'string') return DEFAULT[key];
  if (opts.includes(v as Who)) return v as Who;
  const w = normWord(v) as Who;
  if (opts.includes(w)) return stricter(w, DEFAULT[key]);
  if (STRICT.includes(w)) return STRICT.find((x) => opts.includes(x))!;
  return DEFAULT[key];
}
/* showOnline reads Nobody for false, the number 0 or a spelling of "false"; anything else is not a wish to hide
   (main's JS showed 0 and its SQL hid it: both now hide it) */
const showOnlineOff = (v: unknown) => v === false || v === 0 || (typeof v === 'string' && normWord(v) === 'false');

/* the choice, from an account's settings object (`kid`: under 13). An under-13 account's value is never looser than
   KID_FORCED (forced keys read as forced; a stricter own choice is kept) */
export function choiceOf(s: Record<string, unknown> | null | undefined, key: ChoiceKey, kid = false): Who {
  const own = ownChoice(s ?? {}, key);
  const forced = kid ? KID_FORCED[key] : undefined;
  return forced && STRICT.indexOf(forced) < STRICT.indexOf(own) ? forced : own;
}
function ownChoice(v: Record<string, unknown>, key: ChoiceKey): Who {
  if (key === 'giftsFrom') {
    const g = v.receiveGifts;
    if (g === false) return 'nobody';
    if (typeof g !== 'string') return 'everyone';
    const w = normWord(g);
    return w === 'false' || w === 'nobody' ? 'nobody' : w === 'friends' ? 'friends' : 'everyone';
  }
  if (key === 'onlineWho') return showOnlineOff(v.showOnline) ? 'nobody' : v.onlineWho === undefined ? 'everyone' : readWho(v.onlineWho, key);
  return v[key] === undefined ? DEFAULT[key] : readWho(v[key], key);
}

/* the settings keys the choices are stored in (shared/privacyKeys.ts), and the values a save may write (PUT /api/me
   refuses others) */
export { CHOICE_STORED_KEYS };
const STORED: Readonly<Record<(typeof CHOICE_STORED_KEYS)[number], readonly unknown[]>> = {
  wallPosts: CHOICE_OPTS.wallPosts,
  wallSee: CHOICE_OPTS.wallSee,
  giftsSee: CHOICE_OPTS.giftsSee,
  messagesFrom: CHOICE_OPTS.messagesFrom,
  invitesFrom: CHOICE_OPTS.invitesFrom,
  onlineWho: CHOICE_OPTS.onlineWho,
  receiveGifts: [true, false, 'friends'],
  showOnline: [true, false],
  groupsOnProfile: [true, false],
};
/* a save's privacy values: null when fine, else the first bad key. `was`: the stored settings; a value that is
   already stored is let through unchanged (an old page re-saving what it had never fails the whole save) */
export function badChoiceValue(next: Record<string, unknown>, was: Record<string, unknown>): string | null {
  for (const k of CHOICE_STORED_KEYS) {
    if (!(k in next) || next[k] === undefined || next[k] === null) continue;
    if (STORED[k].includes(next[k])) continue;
    if (JSON.stringify(next[k]) === JSON.stringify(was[k])) continue;
    return k;
  }
  return null;
}
export function signupSettings(s: Record<string, unknown>): Record<string, unknown> {
  const out = { ...s };
  for (const k of CHOICE_STORED_KEYS) if (k in out && !STORED[k].includes(out[k])) delete out[k];
  return out;
}

/* the settings to save for a choice */
export function choicePatch(key: ChoiceKey, who: Who): Record<string, unknown> {
  if (key === 'giftsFrom') return { receiveGifts: who === 'everyone' ? true : who === 'nobody' ? false : 'friends' };
  if (key === 'onlineWho') return who === 'nobody' ? { showOnline: false } : { showOnline: true, onlineWho: who };
  return { [key]: who };
}

/* refusals that read the same for a block and a choice, so neither tells a stranger they are blocked */
export const MSG_SHUT = 'You can’t message this player.';
export const INVITE_SHUT = 'You can’t invite this player.';
