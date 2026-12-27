/* The profile's Member of block (server/profileGroups.ts reads it, pages/Profile.tsx draws it): the player's clan, their
   community and their teams, in the profile's own answer (GET /api/profile/<name> `groups`). Clans and Communities are
   separate features; Teams are scrim rosters a clan can hold. Today an account is
   in one clan at most (clan_members_user), one community at most (community_members_user) and three teams at most
   (TEAMS_PER_PLAYER), so the block is five rows at most and needs no paging.

   Who sees it: the player always; anyone else only while the player's profile is not hidden (under 13, waiting to be
   deleted), neither has blocked the other, and the player's Settings > Privacy choice "Show my clan, communities and
   teams on my profile" (users.settings groupsOnProfile, on unless false) is on. An invite-only community is shown only
   to its members and staff, as its member list is (server/communities.ts view seeRoster). */

/* the settings key (shared/privacyKeys.ts lists it with the other stored privacy keys) */
const GROUPS_KEY = 'groupsOnProfile';
/* off only for false, the number 0 or a spelling of "false" (as showOnline: fail closed); unset, true or anything else is on */
export function groupsShown(settings: Record<string, unknown> | null | undefined): boolean {
  const v = settings?.[GROUPS_KEY];
  return !(v === false || v === 0 || (typeof v === 'string' && v.trim().toLowerCase() === 'false'));
}

export interface GroupClan {
  name: string;
  tag: string;
  role?: 'owner' | 'officer';
}
export interface GroupCommunity {
  id: number;
  name: string;
  tag: string;
  role?: 'owner' | 'officer';
  /* invite only: on your own profile, so See as others do can leave it out */
  closed?: true;
}
export interface GroupTeam {
  tag: string;
  name: string;
  /* the captain or a co-captain (teams.ts CAPTAINS); a plain member is left out */
  role?: 'captain' | 'co';
  /* the clan holding the team, when every member of the team is in it (server/clans.ts teamFits) */
  clan?: { name: string; tag: string };
}
export interface ProfileGroups {
  clan: GroupClan | null;
  communities: GroupCommunity[];
  teams: GroupTeam[];
  /* your own profile with the choice off: only you see it */
  onlyYou?: true;
}
