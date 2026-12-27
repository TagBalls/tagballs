import { Link } from './bits';
import { BADGE_CLS } from './mapCard';
import { PLACE_LISTS, PLACE_NAME, TOP_RULE, agoText, badgesOf, exactDate, fmtCount, fullCount, likedPct, ratedOf, type Places, type StatsOf } from '../../shared/mapStats';
import './mapStatsPanel.css';

/* what the page has: the stats answer, the votes and the publish date */
interface PanelStats extends StatsOf {
  places?: Places;
  lastPlayed?: number | null;
  avgSeconds?: number;
  avgCaps?: number;
  games?: number;
  lists?: number;
  comments?: number;
}

const SORT_OF = { pop: 'trending', hot: 'hot', top: 'top' } as const;
/* a tile has room for the whole number up to 9,999 */
const tileCount = (n: number) => (n < 10_000 ? fullCount(n) : fmtCount(n));
const fmtLen = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/* a tile: the short number, the whole of it on hover and to screen readers */
function Tile({ v, full, k, sub, hl }: { v: string; full: string; k: string; sub?: string; hl?: boolean }) {
  return (
    <div className={`panel stat-tile${hl ? ' hl' : ''}`} title={full}>
      <span className="v" aria-hidden="true">{v}</span>
      <span className="k" aria-hidden="true">{k}</span>
      {sub && <span className="msp-sub" aria-hidden="true">{sub}</span>}
      <span className="mc-sr">{full}</span>
    </div>
  );
}

/* the badges a map earned, each saying why (the map page's head) */
export function MapBadges({ m }: { m: StatsOf }) {
  const bs = badgesOf(m);
  if (!bs.length) return null;
  return (
    <span className="msp-badges" data-testid="map-badges">
      {bs.map((b) => <span key={b.key} className={`pill ${BADGE_CLS[b.key]}`} title={b.why}>{b.label}<span className="mc-sr">: {b.why}</span></span>)}
    </span>
  );
}

export function MapStatsPanel({ s }: { s: PanelStats }) {
  const plays = s.plays ?? 0, week = s.week ?? 0, prev = s.prev ?? 0, players = s.players ?? 0, favs = s.favs ?? 0;
  const rated = ratedOf(s);
  const facts: { text: string; full?: string }[] = [];
  if (s.created) facts.push({ text: `Published ${agoText(s.created)}`, full: exactDate(s.created) });
  if (s.updated && s.created && s.updated - s.created > 60_000) facts.push({ text: `Updated ${agoText(s.updated)}`, full: exactDate(s.updated) });
  if (s.lastPlayed) facts.push({ text: `Last played ${agoText(s.lastPlayed)}`, full: exactDate(s.lastPlayed) });
  if (s.avgSeconds) facts.push({ text: `${fmtLen(s.avgSeconds)} a game` });
  if (s.games && s.avgCaps) facts.push({ text: `${s.avgCaps} caps a game` });
  if (s.lists) facts.push({ text: `In ${fullCount(s.lists)} ${s.lists === 1 ? 'list' : 'lists'}` });
  if (s.comments) facts.push({ text: `${fullCount(s.comments)} ${s.comments === 1 ? 'comment' : 'comments'}` });
  const places = PLACE_LISTS.filter((l) => s.places?.[l]);
  return (
    <section className="msp" aria-label="Numbers" data-testid="map-stats-panel">
      <div className="stat-tiles map-stat-tiles msp-tiles" data-testid="map-tiles">
        <Tile hl v={tileCount(plays)} full={`${fullCount(plays)} ${plays === 1 ? 'play' : 'plays'}`} k="Plays" />
        <Tile v={tileCount(week)} full={`${fullCount(week)} plays in the last 7 days, ${fullCount(prev)} the 7 days before`} k="This week" sub={`${fmtCount(prev)} the week before`} />
        <Tile v={tileCount(players)} full={`${fullCount(players)} signed-in ${players === 1 ? 'player' : 'players'} finished a game here`} k="Players" />
        <Tile v={tileCount(favs)} full={`${fullCount(favs)} ${favs === 1 ? 'favorite' : 'favorites'}`} k="Favorites" />
        <Tile
          v={rated ? `${likedPct(s)}%` : '–'}
          full={rated ? `${likedPct(s)}% liked: ${fullCount(s.up ?? 0)} likes, ${fullCount(s.meh ?? 0)} meh, ${fullCount(s.down ?? 0)} dislikes` : 'No ratings yet'}
          k="Liked"
          sub={rated ? `${fullCount(rated)} ${rated === 1 ? 'rating' : 'ratings'}` : 'No ratings yet'}
        />
      </div>
      {facts.length > 0 && (
        <p className="msp-facts" data-testid="map-facts">
          {facts.map((f, i) => <span key={i} title={f.full}>{f.text}</span>)}
        </p>
      )}
      {(places.length > 0 || !s.topRated) && (
        <p className="msp-places" data-testid="map-places">
          {places.map((l) => (
            <Link key={l} to={`/maps?tab=browse&sort=${SORT_OF[l]}`} className="msp-place">#{s.places![l]} in {PLACE_NAME[l]}</Link>
          ))}
          {!s.topRated && (
            <span className="msp-wait" title={`Top rated counts a map from ${TOP_RULE.minRatings} ratings and ${TOP_RULE.minPlays} plays`}>
              Top rated from {TOP_RULE.minRatings} ratings and {TOP_RULE.minPlays} plays: {Math.min(rated, TOP_RULE.minRatings)} of {TOP_RULE.minRatings} ratings, {Math.min(plays, TOP_RULE.minPlays)} of {TOP_RULE.minPlays} plays
            </span>
          )}
        </p>
      )}
    </section>
  );
}
