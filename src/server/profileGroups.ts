import type { Sql, UserRow } from './db';
import { profileHidden } from './privacy';
import { settingsOf } from './privacyChoices';
import { CLANS_ON } from '../shared/clansLive';
import { COMMUNITIES_ON } from '../shared/communitiesLive';
import { TEAMS_PER_PLAYER } from '../shared/teams';
import { groupsShown, type GroupClan, type GroupCommunity, type GroupTeam, type ProfileGroups } from '../shared/profileGroups';

/* at most this many communities are read (one today: community_members_user is unique) */
const COMMUNITIES_READ = 6;

const CLAN_SQL = 'SELECT c.name, c.tag, m.role FROM clan_members m JOIN clans c ON c.id = m.clan_id WHERE m.user_id = ? AND c.disbanded = 0';
const COMMUNITY_SQL =
  `SELECT c.id, c.name, c.tag, c.mode, m.role, EXISTS (SELECT 1 FROM community_members v WHERE v.community_id = c.id AND v.user_id = ?) AS seen
   FROM community_members m JOIN communities c ON c.id = m.community_id WHERE m.user_id = ? AND c.disbanded = 0 AND c.hidden = 0 ORDER BY m.joined, c.id LIMIT ${COMMUNITIES_READ}`;
/* (the clan only while every member of the team is in it: clans.ts teamFits, read here without pruning) */
const TEAM_COLS = 'SELECT t.tag, t.name, m.role';
const TEAM_FROM = 'FROM team_members m JOIN teams t ON t.id = m.team_id';
const TEAM_WHERE = `WHERE m.user_id = ? AND t.disbanded = 0 ORDER BY m.joined, t.id LIMIT ${TEAMS_PER_PLAYER}`;
const TEAM_SQL_CLANS =
  `${TEAM_COLS}, k.name AS clan_name, k.tag AS clan_tag ${TEAM_FROM}
   LEFT JOIN clan_teams ct ON ct.team_id = t.id
   LEFT JOIN clans k ON k.id = ct.clan_id AND k.disbanded = 0
     AND NOT EXISTS (SELECT 1 FROM team_members x WHERE x.team_id = t.id AND NOT EXISTS (SELECT 1 FROM clan_members y WHERE y.clan_id = ct.clan_id AND y.user_id = x.user_id))
   ${TEAM_WHERE}`;
const TEAM_SQL = `${TEAM_COLS} ${TEAM_FROM} ${TEAM_WHERE}`;
const BLOCK_SQL = 'SELECT 1 FROM blocks WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?) LIMIT 1';

const lead = (r: string): 'owner' | 'officer' | undefined => (r === 'owner' || r === 'officer' ? r : undefined);

function groupsVisible(sql: Sql, owner: UserRow, viewer: UserRow | null | undefined): boolean {
  if (viewer && viewer.id === owner.id) return true;
  if (profileHidden(owner) || !groupsShown(settingsOf(owner))) return false;
  if (viewer) {
    try {
      if (sql.get(BLOCK_SQL, owner.id, viewer.id, viewer.id, owner.id)) return false;
    } catch {
      /* (a fresh database without the table yet) */
    }
  }
  return true;
}

/* the block for this viewer, or undefined when they see none. `staff`: asked only for an invite-only community the
   viewer is not in (moderators see its member list) */
export function profileGroups(sql: Sql, owner: UserRow, viewer: UserRow | null | undefined, staff: () => boolean = () => false): ProfileGroups | undefined {
  if (!groupsVisible(sql, owner, viewer)) return undefined;
  const self = !!viewer && viewer.id === owner.id;
  let clan: GroupClan | null = null;
  if (CLANS_ON) {
    const r = sql.get<{ name: string; tag: string; role: string }>(CLAN_SQL, owner.id);
    if (r) clan = { name: r.name, tag: r.tag, ...(lead(r.role) ? { role: lead(r.role) } : {}) };
  }
  const communities: GroupCommunity[] = [];
  if (COMMUNITIES_ON) {
    let isStaff: boolean | undefined;
    for (const r of sql.all<{ id: number; name: string; tag: string; mode: string; role: string; seen: number }>(COMMUNITY_SQL, viewer?.id ?? 0, owner.id)) {
      const closed = r.mode === 'invite';
      if (closed && !self && !r.seen && !(isStaff ??= !!viewer && staff())) continue;
      communities.push({ id: r.id, name: r.name, tag: r.tag, ...(lead(r.role) ? { role: lead(r.role) } : {}), ...(closed && self ? { closed: true as const } : {}) });
    }
  }
  const teams: GroupTeam[] = sql
    .all<{ tag: string; name: string; role: string; clan_name?: string | null; clan_tag?: string | null }>(CLANS_ON ? TEAM_SQL_CLANS : TEAM_SQL, owner.id)
    .map((r) => ({ tag: r.tag, name: r.name, ...(r.role === 'captain' || r.role === 'co' ? { role: r.role as 'captain' | 'co' } : {}), ...(r.clan_name && r.clan_tag ? { clan: { name: r.clan_name, tag: r.clan_tag } } : {}) }));
  return { clan, communities, teams, ...(self && !groupsShown(settingsOf(owner)) ? { onlyYou: true as const } : {}) };
}
