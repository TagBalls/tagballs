import { aboutProblem, cleanAbout, cleanName, nameKey, nameProblem } from './communities';
import { blockedText } from './slurs';
import { staffyName } from './names';
import type { Presence, SocialUser } from './social';

export { CLANS_ON } from './clansLive';
export { aboutProblem, cleanAbout, cleanName, nameKey };

export const CLAN_MAX = 1000;
/* officers: 5, one more per 20 members, at most 50 */
export const officersMax = (members: number) => Math.min(50, 5 + Math.floor(Math.max(0, members) / 20));
/* asks waiting on one clan, one player's asks out at once, invites waiting on one clan */
export const REQUESTS_MAX = 200;
export const ASKS_PER_PLAYER = 3;
export const INVITES_MAX = 50;
/* the member list: a page */
export const MEMBERS_PER = 50;
/* teams a clan holds */
export const CLAN_TEAMS_MAX = 20;
/* leaving: this long before joining another; removed: this long before that one again; an ask turned down: this long
   before asking that clan again */
export const LEAVE_COOLDOWN_MS = 12 * 3600_000;
export const REMOVED_MS = 7 * 86_400_000;
export const DECLINED_MS = 3 * 86_400_000;
export const CREATE_AGE_MS = 3 * 86_400_000;
export const CREATE_LEVEL = 5;
export const RENAME_MS = 7 * 86_400_000;
/* an old name or tag (after a rename or a disband) nobody else takes for this long; the old address leads to the new */
export const NAME_HOLD_MS = 90 * 86_400_000;
export const ABOUT_MAX = 140;
export const LIST_PER = 24;
/* joins by the invite link a clan an hour (a leaked link can't fill it with alts in one go) */
export const LINK_JOINS_PER_HOUR = 200; /* example value */
export const OFFICER_REMOVES_PER_DAY = 100; /* example value */
/* clans one account makes a day; invites by name one officer sends a day (kept in World's SQLite: server/clans.ts countHit) */
export const CREATES_PER_DAY = 5; /* example value */
export const INVITES_PER_DAY = 30; /* example value */

export type ClanRole = 'owner' | 'officer' | 'member';
export type ClanMode = 'ask' | 'invite';
export const isClanMode = (v: unknown): v is ClanMode => v === 'ask' || v === 'invite';
export const RANK: Record<ClanRole, number> = { owner: 0, officer: 1, member: 2 };

export type ClanPower = 'edit' | 'officers' | 'transfer' | 'disband' | 'answer' | 'invite' | 'remove' | 'removeOfficer' | 'link' | 'teams';
const POWERS: Record<ClanRole, readonly ClanPower[]> = {
  owner: ['edit', 'officers', 'transfer', 'disband', 'answer', 'invite', 'remove', 'removeOfficer', 'link', 'teams'],
  officer: ['answer', 'invite', 'remove', 'link', 'teams'],
  member: [],
};
export const mayDo = (role: ClanRole | null | undefined, p: ClanPower) => !!role && POWERS[role].includes(p);

const CLAN_TAG_RE = /^[A-Za-z0-9]{2,5}$/;
export const cleanTag = (v: unknown) => String(v ?? '').trim().toUpperCase();
/* tags kept for the site, staff and bots (the community rule, shared/communities.ts RESERVED_TAG, over the name key) */
const RESERVED_TAG = /mod|adm|sta?f|dev|^(?:tb|tgb|tp|gm|sys|bot|cpu|tag|bal|off|help|news|nul)|^al$/;
const CLAN_RESERVED_TAGS = new Set(['root', 'ceo', 'cto', 'coo', 'ops', 'hq', 'sysop', 'suprt', 'supp', 'ofcl', 'ofc', 'rankd', 'team'].map(nameKey));
export function classicGameblem(tag: string): 'tag' | 'tagWord' | null {
  if (!CLAN_TAG_RE.test(tag)) return 'tag';
  if (blockedText(tag) || staffyName(tag) || RESERVED_TAG.test(nameKey(tag)) || CLAN_RESERVED_TAGS.has(nameKey(tag))) return 'tagWord';
  return null;
}

const CLAN_STAFF_WORDS = new Set(['dev', 'devs', 'staf', 'stafs', 'stf', 'admn', 'admns', 'mods', 'owners', 'sysop', 'helpdesk', 'tagbal', 'tagball', 'tgballs', 'tagbals'].map(nameKey));
export function clanNameProblem(name: string): 'name' | 'nameWord' | null {
  const np = nameProblem(name);
  if (np) return np === 'name' ? 'name' : 'nameWord';
  const words = name.split(/[\s.'&-]+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    if (CLAN_STAFF_WORDS.has(nameKey(words[i]))) return 'nameWord';
    for (let k = 2; k <= 3 && i + k <= words.length; k++) {
      const joined = words.slice(i, i + k).join('');
      if (staffyName(joined) || CLAN_STAFF_WORDS.has(nameKey(joined))) return 'nameWord';
    }
  }
  return null;
}

/* a clan's address: /clan/<name>, spaces as _ (the community-home rule), found again by its name key */
const clanSlug = (name: string) => encodeURIComponent(name.replace(/ /g, '_'));
export const clanHref = (name: string) => `/clan/${clanSlug(name)}`;
export const slugKey = (slug: string) => {
  try {
    return nameKey(decodeURIComponent(slug).replace(/_/g, ' '));
  } catch {
    return '';
  }
};

export interface ClanLite {
  id: number;
  name: string;
  tag: string;
  about: string;
  mode: ClanMode;
  members: number;
  /* members on in the last 7 days (real last-seen times) */
  active: number;
  teams: number;
  created: number;
}
export interface ClanMember extends SocialUser {
  role: ClanRole;
  joined: number;
  presence?: Presence;
}
export interface ClanTeam {
  id: number;
  name: string;
  tag: string;
  color: string;
  rating: number;
  members: number;
}
export interface ClanView extends ClanLite {
  roster: ClanMember[];
  rosterTotal: number;
  teamsList: ClanTeam[];
  /* members on now (who show online) */
  online: number;
  you: { role: ClanRole; joined: number } | null;
  door: 'ask' | 'asked' | 'invited' | 'full' | 'closed' | 'member' | 'elsewhere' | 'cooldown' | 'kid' | 'out';
  requests?: (SocialUser & { at: number })[];
  invites?: SocialUser[];
  link?: string;
  /* your teams you could put in (captain, all members in the clan, not in a clan) */
  attachable?: { id: number; name: string; tag: string }[];
  staff?: boolean;
  hidden?: boolean;
  renameAt?: number;
}
export interface ClanMemberPage {
  rows: ClanMember[];
  total: number;
  page: number;
}
export interface ClanList {
  rows: ClanLite[];
  total: number;
  page: number;
  per: number;
}
export interface MyClan {
  clan: ClanLite | null;
  role: ClanRole | null;
  invites: (ClanLite & { by: string | null })[];
  cooldown: number;
  canCreate: boolean;
  why?: 'age' | 'level' | 'kid' | 'member' | 'answer' | 'cooldown';
}
export interface ClanTag {
  tag: string;
  name: string;
}
