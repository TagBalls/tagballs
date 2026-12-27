import type { SocialUser } from './social';

/* friends you add when starting one (you make it 3 to 10 people) */
export const FCHAT_MIN_ADD = 2;
export const FCHAT_MAX_ADD = 9;
/* people in one chat at most, you included */
export const FCHAT_MAX_PEOPLE = 10;
/* chats one account is in at most */
export const FCHAT_PER_ACCOUNT = 20;
/* chats one person can put another in (they are still in, whether or not that person stayed): one friend can't fill
   your FCHAT_PER_ACCOUNT */
export const FCHAT_ADDED_MAX = 5;
/* new chats one account starts an hour */
export const FCHAT_NEW_PER_HOUR = 20; /* example value */
/* lines kept a chat (trimmed back to this every FCHAT_TRIM_EVERY lines) */
export const FCHAT_KEEP = 300;
export const FCHAT_TRIM_EVERY = 50;
/* a read after the newest line the page has, and one page of Older */
export const FCHAT_AFTER = 100;
export const FCHAT_BEFORE = 50;

export interface FChatLine {
  id: number;
  /* the sender's account name and the name shown */
  from: string;
  name: string;
  text: string;
  at: number;
  mine?: true;
  /* your own line's key, as your page sent it (server/friendChats.ts: a retry with it gets this line back) */
  key?: string;
}

export interface FChatSummary {
  id: number;
  /* the other members, oldest first (you are left out) */
  members: SocialUser[];
  /* the newest line you can read (none yet: null) */
  last: { from: string; name: string; text: string; at: number; mine?: true } | null;
  unread: number;
  /* everyone else left: read only, Leave chat ends it */
  alone?: true;
  /* newest activity (a line, or when it was made), for the list's order */
  at: number;
}

/* GET /api/fchats/<id> */
export interface FChatData {
  id: number;
  members: SocialUser[];
  lines: FChatLine[];
  /* older lines exist before the first one sent (Older) */
  more: boolean;
  alone?: true;
}

/* "Ana, Bo and 2 more": the first two names, then how many more */
export function fchatTitle(members: readonly Pick<SocialUser, 'name' | 'displayName'>[]): string {
  const n = members.map((m) => m.displayName || m.name);
  if (!n.length) return 'Chat';
  if (n.length === 1) return n[0];
  if (n.length === 2) return `${n[0]} and ${n[1]}`;
  if (n.length === 3) return `${n[0]}, ${n[1]} and ${n[2]}`;
  return `${n[0]}, ${n[1]} and ${n.length - 2} more`;
}

export function fchatMerge<T extends { id: number; temp?: number; key?: string }>(cur: readonly T[], add: readonly T[]): T[] {
  const byId = new Map<number, T>();
  for (const l of [...cur, ...add]) if (l.temp === undefined && !byId.has(l.id)) byId.set(l.id, l);
  const keys = new Set([...byId.values()].flatMap((l) => (l.key ? [l.key] : [])));
  return [...[...byId.values()].sort((a, b) => a.id - b.id), ...cur.filter((l) => l.temp !== undefined && !(l.key && keys.has(l.key)))];
}
