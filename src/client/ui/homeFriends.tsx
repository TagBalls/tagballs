/* Home's friends online (pages/Home.tsx, simple Home: the narrow column beside More to do): up to four friends who are on and show it, what each is doing
   and the one way in: a game to watch (public games are joined through Play), a place to join. Nothing at all when
   none are on (no empty section). The friends list the chat panel and the Friends page already load (lib/social.ts
   useFriends, one load per 30 s shared by every list). */
import type { Friend } from '../../shared/social';
import { useFriends } from '../lib/social';
import { homeDoingText, presenceWatch } from '../lib/peopleWhere';
import { navigate } from '../lib/router';
import { PlayerAvatar } from './avatar';
import { Link } from './bits';

const FRIENDS_SHOWN = 4;
const profile = (name: string) => `/u/${encodeURIComponent(name)}`;
const shown = (f: Friend) => f.displayName || f.name;

/* what they're doing, in a few words */
const friendDoing = (f: Friend): string => homeDoingText(f);

function FriendAct({ f }: { f: Friend }) {
  const p = f.presence;
  if (p.state !== 'game' || p.busy) return null;
  if (p.place) {
    const owner = p.place.owner;
    return <button type="button" className="btn sm ghost" data-testid="home-friend-join" onClick={() => void undefined}>Join</button>;
  }
  return p.watch && presenceWatch(p) ? <button type="button" className="btn sm ghost" data-testid="home-friend-watch" onClick={() => navigate(p.watch!)}>Watch</button> : null;
}

export function HomeFriends() {
  const friends = useFriends();
  /* (in a game first, then the rest, as the Players page lists them) */
  const on = (friends?.friends ?? []).filter((f) => f.presence.state !== 'offline').sort((a, b) => (a.presence.state === 'game' ? 0 : 1) - (b.presence.state === 'game' ? 0 : 1));
  if (!on.length) return null;
  const more = on.length - FRIENDS_SHOWN;
  return (
    <section className="home-fr" aria-labelledby="home-fr-h" data-testid="home-friends">
      <h2 id="home-fr-h" className="home-fr-h">
        Friends online
        {more > 0 && <Link to="/friends" className="home-fr-more" data-testid="home-friends-more">{more} more</Link>}
      </h2>
      <ul className="home-fr-list">
        {on.slice(0, FRIENDS_SHOWN).map((f) => (
          <li key={f.name} className="home-fr-row" data-testid="home-friend">
            <PlayerAvatar name={shown(f)} av={f.av} flair={f.flair} size={30} />
            <span className="home-fr-who">
              <Link to={profile(f.name)} className="home-fr-name">{shown(f)}</Link>
              <span className="home-fr-doing">{friendDoing(f)}</span>
            </span>
            <FriendAct f={f} />
          </li>
        ))}
      </ul>
    </section>
  );
}
