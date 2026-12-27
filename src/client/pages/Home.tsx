import { useState } from 'react';
import type { OnlineData } from '../../shared/social';
import type { WaitView } from '../../shared/waiting';
import { usePulse, usePulseNeed } from '../lib/pulse';
import { isTouch } from '../lib/device';
import { prefetchRoute } from '../lib/lazyPage';
import { useMe } from '../lib/me';
import { useGroup } from '../lib/group';
import { Link } from '../ui/bits';

import { IconChat, IconChevron, IconCup, IconEye, IconMap, IconPlay, IconTrophy, IconUsers } from '../ui/icons';
import { lazyPart } from '../ui/lazyPart';

import { TAGLINE_LINE, TAGLINE_TOP } from '../../shared/tagline';
import { fmtCount, fullCount } from '../../shared/compactCount';
import { homeSimpleOn } from '../../shared/homeSimpleLive';
import { PLAYER_LEAGUES_ON } from '../../shared/playerLeaguesLive';
import { HANGOUTS_LIVE } from '../../shared/hangoutsLive';
import './home.css';
import './homeSimple.css';

/* How to play: the basic keys from your bindings (ui/homeKeys.tsx); its box holds its place while it loads */
const HomeKeys = lazyPart(() => import('../ui/homeKeys').then((m) => m.HomeKeys), <section className="home-keys" aria-hidden style={{ minHeight: 196 }} />);
/* friends online (ui/homeFriends.tsx): signed in only, so a guest loads nothing more */
const HomeFriends = lazyPart(() => import('../ui/homeFriends').then((m) => m.HomeFriends));

/* the Server chip (ui/serverNear.tsx RegionChip: your region and ping, opens Joiner settings), last in the row so the
   links before it never move while it loads */
const RegionChip = lazyPart(() => import('../ui/serverNear').then((m) => m.RegionChip));

/* the line plain but for its last sentence, in the site's two-colour accent (as before) */
const taglineParts = TAGLINE_LINE.split(/(?<=\.)\s+/);
const TAGLINE_LAST = taglineParts.length > 1 ? taglineParts.pop()! : '';
const TAGLINE_LEAD = taglineParts.join(' ');

/* the count line's words: people in games and in line while anyone else is on, else that nobody is; null until the
   first answer (the line keeps its height) */
function countLine(online: OnlineData | undefined, wait: WaitView | undefined): { text: string; title?: string } | null {
  /* (no online numbers yet, or the presence answer came without them: the line's own count if anyone is in it) */
  if (!online) return wait?.total ? { text: `${fmtCount(wait.total)} in line`, title: `${fullCount(wait.total)} in line` } : null;
  const playing = online.inGames ?? 0;
  const inLine = wait?.total ?? 0;
  const parts: string[] = [];
  const full: string[] = [];
  if (playing > 0) (parts.push(`${fmtCount(playing)} in games`), full.push(`${fullCount(playing)} in games`));
  if (inLine > 0) (parts.push(`${fmtCount(inLine)} in line`), full.push(`${fullCount(inLine)} in line`));
  if (parts.length) return { text: parts.join(' · '), title: full.join(' · ') };
  /* (you are one of the online number) */
  if (online.online > 1) return { text: `${fmtCount(online.online)} online`, title: `${fullCount(online.online)} online` };
  return { text: 'Nobody else is on right now.' };
}

/* the quick links under Play: one quiet row (wraps on a phone), the old Home's Groups and Server chip among them */
function HomeLinks({ touch }: { touch: boolean }) {
  const group = useGroup();
  return (
    <nav className="home-links" aria-label="Quick links" data-testid="home-links">
      <Link to={group.code ? `/group/${group.code}` : '/groups'} className="btn ghost sm" data-testid="home-group">
        <IconUsers size={15} />
        {group.code ? 'Your group' : 'Groups'}
      </Link>
      <Link to="/leaders" className="btn ghost sm" data-testid="home-leaders">
        <IconTrophy size={15} />
        Leaderboards
      </Link>
      {PLAYER_LEAGUES_ON && (
        <Link to="/leagues" className="btn ghost sm" data-testid="home-leagues">
          <IconCup size={15} />
          Leagues
        </Link>
      )}
      {HANGOUTS_LIVE && !touch && (
        <Link to="/hangouts" className="btn ghost sm" data-testid="home-hangouts">
          <IconChat size={15} />
          Hangouts
        </Link>
      )}
      <Link to="/maps" className="btn ghost sm" data-testid="home-maps">
        <IconMap size={15} />
        Maps
      </Link>
      {!touch && <RegionChip testid="home-region-chip" />}
    </nav>
  );
}

export default function Home() {
  const [simple] = useState(homeSimpleOn);
  return simple ? <HomeSimple /> : null;
}

function HomeSimple() {
  const [touch] = useState(isTouch);
  const me = useMe();
  /* the online numbers the top bar already polls, and the line's count on the same poll every 10 s */
  usePulseNeed(touch ? null : { lists: ['wait'], every: 10_000 });
  const online = usePulse<OnlineData>('online');
  const wait = usePulse<WaitView>('wait');
  const count = countLine(online, wait);
  const warm = () => prefetchRoute('/games');
  return (
    <div className="page home home-s" data-testid="home-simple">
      <section className="hero home-hero">
        
        { }
        

        <div className="hero-copy home-pitch">
          <span className="eyebrow home-eyebrow">{TAGLINE_TOP}</span>
          <h1 className="home-title">{TAGLINE_LEAD} {TAGLINE_LAST && <span className="home-accent">{TAGLINE_LAST}</span>}</h1>
          <div className="home-cta">
            {touch ? (
              /* phones: watch a game (playing needs a keyboard) */
              <Link to="/watch" className="btn primary home-go" data-testid="home-watch">
                <IconEye size={22} />
                Watch a game
              </Link>
            ) : (
              <>
                { }
                <Link to="/games" className="btn primary home-go home-go-big" data-testid="home-play" onPointerEnter={warm} onFocus={warm}>
                  <IconPlay size={30} />
                  Play now
                </Link>
                {!me && <Link to="/account" className="btn ghost home-go2" data-testid="home-signin">Sign in</Link>}
              </>
            )}
          </div>
          <HomeLinks touch={touch} />
          <p className="home-meta" data-testid="home-count" title={!touch ? count?.title : undefined}>
            {touch ? 'Play on a computer.' : count?.text ?? ' '}
          </p>
          {!touch && (
            <Link to="/games" className="home-more" data-testid="home-ways">
              More ways to play
              <IconChevron size={14} />
            </Link>
          )}
          { }
          
        </div>
        {/* one grid: More to do, and beside it (under it on a phone) friends online and the latest news */}
        <div className="home-low">
          
          <aside className="home-side">
            {me && !touch && <HomeFriends />}
            
            {/* the basic keys, from your own bindings (ui/homeKeys.tsx); desktop only */}
            {!touch && <HomeKeys />}
          </aside>
        </div>
      </section>
    </div>
  );
}
