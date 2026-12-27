/* The profile's Member of block (shared/profileGroups.ts; the server decides what each viewer gets, server/profileGroups.ts):
   one row per kind, the clan, the community and the teams, each a link to its page with the player's role when they
   lead. Someone else's profile shows only the kinds they have (nothing at all when none); your own shows one line per
   empty kind with the way to find or make one. See as others do (`preview`) shows it as a stranger would: nothing while
   the choice is off, no empty rows, no invite-only community. Styles: pages/Profile.styles.css (.profile-groups). */
import { CLANS_ON } from '../../shared/clansLive';
import { COMMUNITIES_ON } from '../../shared/communitiesLive';
import { communityHref } from '../../shared/communityPath';
import type { ProfileGroups as Groups } from '../../shared/profileGroups';
import { Link } from './bits';

/* a clan's address (shared/clans.ts clanHref, written here so the profile's first load doesn't carry the clan rules) */
const clanHref = (name: string) => `/clan/${encodeURIComponent(name.replace(/ /g, '_'))}`;
const ROLE = { owner: 'Owner', officer: 'Officer', captain: 'Captain', co: 'Co-captain' } as const;

export function ProfileGroups({ groups, mine, preview }: { groups: Groups | undefined; mine: boolean; preview: boolean }) {
  if (!groups || (preview && groups.onlyYou)) return null;
  const own = mine && !preview;
  const communities = preview ? groups.communities.filter((c) => !c.closed) : groups.communities;
  const clanRow = CLANS_ON && (groups.clan || own);
  const cmRow = COMMUNITIES_ON && (communities.length > 0 || own);
  const teamRow = groups.teams.length > 0 || own;
  if (!clanRow && !cmRow && !teamRow) return null;
  /* nothing in any kind: your own shows the three ways in, someone else's shows nothing (above) */
  return (
    <section className="panel profile-card profile-groups" data-testid="profile-groups">
      <div className="profile-card-head">
        <h3>Member of</h3>
        {own && groups.onlyYou && <span className="muted small" data-testid="profile-groups-only-you">Only you see this</span>}
      </div>
      <dl className="profile-groups-list">
        {clanRow && (
          <div data-testid="profile-groups-clan">
            <dt>Clan</dt>
            <dd>
              {groups.clan ? (
                <span className="profile-group">
                  <Link to={clanHref(groups.clan.name)} data-testid="profile-group-clan"><b className="profile-group-tag">[{groups.clan.tag}]</b> {groups.clan.name}</Link>
                  {groups.clan.role && <span className="muted">{ROLE[groups.clan.role]}</span>}
                </span>
              ) : (
                <Link to="/clans" className="profile-group-find">Find a clan</Link>
              )}
            </dd>
          </div>
        )}
        {cmRow && (
          <div data-testid="profile-groups-communities">
            <dt>{communities.length > 1 ? 'Communities' : 'Community'}</dt>
            <dd>
              {communities.length ? communities.map((c) => (
                <span key={c.id} className="profile-group">
                  <Link to={communityHref(c)} data-testid="cm-name">{c.name}</Link>
                  <span className="muted">[{c.tag}]{c.role ? ` ${ROLE[c.role]}` : ''}</span>
                </span>
              )) : (
                <Link to="/communities" className="profile-group-find">Find a community</Link>
              )}
            </dd>
          </div>
        )}
        {teamRow && (
          <div data-testid="profile-groups-teams">
            <dt>{groups.teams.length > 1 ? 'Teams' : 'Team'}</dt>
            <dd>
              {groups.teams.length ? groups.teams.map((t) => (
                <span key={t.tag} className="profile-group">
                  <Link to={`/team/${encodeURIComponent(t.tag)}`} data-testid="profile-group-team"><b className="profile-group-tag">[{t.tag}]</b> {t.name}</Link>
                  {(t.role || t.clan) && (
                    <span className="muted">
                      {t.role ? ROLE[t.role] : ''}
                      {t.clan && <>{t.role ? ', ' : ''}in <Link to={clanHref(t.clan.name)} title={t.clan.name} className="profile-group-in">[{t.clan.tag}]</Link></>}
                    </span>
                  )}
                </span>
              )) : (
                <Link to="/teams" className="profile-group-find">Make a team</Link>
              )}
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
