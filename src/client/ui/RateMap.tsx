/* Thumbs up and down for a map, with counts. VoteButtons is used by the Maps page; RateMap loads a map's rating
 itself and is used in games (the lobby map card and the end screen). Not the next-map vote (MapVote in Play.tsx). */
/* (its rules from styles.css: first-load CSS split) */
import './RateMap.styles.css';
import { useEffect, useState } from 'react';
import { api, voteMap, type MapRating } from '../lib/api';
import { navigate } from '../lib/router';
import { refreshMe, useMe } from '../lib/me';
import { Link } from './bits';
import { IconThumbDown, IconThumbUp } from './icons';
import { AddToList, FavButton } from './mapLists';
import { MapPreview } from './MapPreview';
import { ReportMapButton } from './ReportMap';
import { MAP_PU_ON } from '../../shared/mapPuLive';
import { creditLine } from '../lib/mapInfo';
import type { MapDef } from '../../shared/map';

/* meh: a level line between thumbs up and down */
const MehIcon = () => (
  <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
    <circle cx="12" cy="12" r="9" />
    <path d="M8 14.5h8M9 9.5h.01M15 9.5h.01" />
  </svg>
);

/* The counts after a vote, shown at once while the server answers. */
function applyVote(r: MapRating, vote: -1 | 0 | 1 | 2): MapRating {
  const up = r.up - (r.myVote === 1 ? 1 : 0) + (vote === 1 ? 1 : 0);
  const down = r.down - (r.myVote === -1 ? 1 : 0) + (vote === -1 ? 1 : 0);
  const meh = (r.meh ?? 0) - (r.myVote === 2 ? 1 : 0) + (vote === 2 ? 1 : 0);
  return { ...r, up, down, meh, score: up - down, myVote: vote };
}

export async function castVote(id: string, cur: MapRating, vote: -1 | 0 | 1 | 2, set: (r: MapRating) => void, onError?: (msg: string) => void, onCoins?: (n: number) => void) {
  set(applyVote(cur, vote));
  try {
    const { coins, ...r } = await voteMap(id, vote);
    set({ ...cur, ...r });
    if (coins) {
      onCoins?.(coins);
      void refreshMe();
    }
  } catch (e) {
    set(cur);
    onError?.((e as Error).message);
  }
}

/* Signed out: on the Maps page a click goes to sign in; in a game the buttons only show counts, so nobody leaves
   mid-game by accident. */
export function VoteButtons({ rating, onVote, signedIn, own, inGame }: {
  rating: MapRating;
  onVote: (v: -1 | 0 | 1 | 2) => void;
  signedIn: boolean;
  own?: boolean;
  inGame?: boolean;
}) {
  const tip = !signedIn ? 'Sign in to vote' : own ? 'Your map' : undefined;
  const click = (v: 1 | -1 | 2) => {
    if (!signedIn) return inGame ? undefined : navigate('/account');
    if (!own) onVote(rating.myVote === v ? 0 : v);
  };
  const locked = (!signedIn && inGame) || own;
  return (
    <div className={`rate${locked ? ' locked' : ''}`} title={tip}>
      {/* like, meh (fine, nothing special), dislike */}
      {([1, 2, -1] as const).map((v) => {
        const on = rating.myVote === v;
        const n = v === 1 ? rating.up : v === 2 ? rating.meh ?? 0 : rating.down;
        return (
          <button
            key={v}
            type="button"
            className={`rate-btn ${v === 1 ? 'up' : v === 2 ? 'meh' : 'down'}${on ? ' on' : ''}`}
            aria-pressed={on}
            aria-label={`${v === 1 ? 'Thumbs up' : v === 2 ? 'Meh' : 'Thumbs down'}: ${n}`}
            title={v === 2 ? 'Meh' : undefined}
            disabled={locked}
            onClick={() => click(v)}
          >
            {v === 1 ? <IconThumbUp size={15} /> : v === 2 ? <MehIcon /> : <IconThumbDown size={15} />}
            <span>{n}</span>
          </button>
        );
      })}
    </div>
  );
}

/* (the end screen's stand-in while the rating is asked: the block drawn at its size, ui/RateMap.tsx RateMap) */
const PENDING: MapRating = { up: 0, down: 0, meh: 0, score: 0, myVote: 0, plays: 0, featured: false, favs: 0, myFav: false };

/* A map's votes, loaded by id. `end`: the end-screen card ("How was Harbor?"); `card`: a row under the lobby map. */
/* `report`: false where the page already has its own Report button (the Tab scoreboard) */
/* `refresh`: ask again when it changes (the end screen, once the game is saved: a full play can rate a trial map) */
export function RateMap({ mapId, mapName, variant, def, report = true, refresh }: { mapId: string; mapName: string; variant: 'end' | 'card'; def?: MapDef; report?: boolean; refresh?: unknown }) {
  const me = useMe();
  const [got, setR] = useState<MapRating | null>(null);
  const [err, setErr] = useState('');
  const [thanks, setThanks] = useState(0);
  const [coins, setCoins] = useState(0);
  useEffect(() => {
    if (!thanks) return;
    const t = setTimeout(() => {
      setThanks(0);
      setCoins(0);
    }, 1900);
    return () => clearTimeout(t);
  }, [thanks]);
  /* (the end screen: the map's rating didn't come; its kept place goes) */
  const [failed, setFailed] = useState(false);
  /* editor test maps can't be rated */
  const rateable = !!mapId && !mapId.startsWith('test-');
  useEffect(() => {
    setErr('');
    if (!rateable) return;
    let live = true;
    api<MapRating>(`/maps/${encodeURIComponent(mapId)}/vote`).then((x) => live && (setR(x), setFailed(false))).catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [mapId, me?.id, refresh]);
  /* a new map starts empty (a refresh keeps what's shown until the answer comes) */
  useEffect(() => {
    setR(null);
    setFailed(false);
  }, [mapId]);
  const pending = !got;
  if (pending && !(variant === 'end' && rateable && !failed)) return null;
  const r = got ?? PENDING;
  /* a trial map on the end screen (server/maptests.ts): only players who played the whole game rate it */
  const trialLocked = variant === 'end' && r.trial?.status === 'testing' && !r.trial.counts && r.trial.why !== 'own';
  const trialNote = !r.trial || variant !== 'end' ? '' : r.trial.counts ? `${r.trial.status === 'hot' ? 'Hot map' : 'Trial map'}. Your rating counts.` : !trialLocked ? '' : r.trial.why === 'new' ? 'Trial map. New accounts rate trial maps after a week.' : r.trial.why === 'guest' ? 'Trial map. Players who played the whole game rate it.' : 'Trial map. Only players who played the whole game rate it.';
  const buttons = (
    <>
      {!trialLocked && <VoteButtons rating={r} signedIn={!!me} own={r.own} inGame onVote={(v) => { if (v !== 0) setThanks(Date.now()); void castVote(mapId, r, v, setR, setErr, (n) => { setCoins(n); setThanks(Date.now()); }); }} />}
      {thanks > 0 && <span key={thanks} className="vote-thanks" data-testid={coins ? 'vote-coins' : undefined}>{coins ? `+${coins} TagCoins` : 'Thanks for voting!'}</span>}
      <FavButton mapId={mapId} favs={r.favs ?? 0} myFav={!!r.myFav} inGame onChange={(f) => setR((x) => x && { ...x, ...f })} onError={setErr} />
    </>
  );
  if (variant === 'card') {
    return (
      <div className="rate-row">
        {buttons}
        <span className="muted small">{r.plays} {r.plays === 1 ? 'play' : 'plays'}</span>
        {/* broken or has an idea: report it right where you rate it */}
        {report && <ReportMapButton mapId={mapId} mapName={mapName} inGame className="btn ghost sm" />}
      </div>
    );
  }
  /* the end screen: the map itself beside the buttons, so you can see what you're rating */
  const credit = def ? creditLine(def) : '';
  return (
    <div className={`end-mini rate-end${def ? ' with-map' : ''}${pending ? ' pending' : ''}`} aria-busy={pending || undefined}>
      {def && <span className="rate-map-art"><MapPreview def={def} maxW={150} maxH={84} /></span>}
      <span className="rate-map-body">
        <span className="k">Rate map</span>
        <span className="v small">{r.own ? `Your map, ${mapName}` : `How was ${mapName}?`}</span>
        {credit && <span className="rate-map-by">{credit}</span>}
        {trialNote && <span className={`rate-map-trial${r.trial?.counts ? ' counts' : ''}`}>{trialNote}</span>}
        {/* (its place kept, nothing to press or read until the rating comes) */}
        <span className="s" style={pending ? { visibility: 'hidden' } : undefined} aria-hidden={pending || undefined}>
          {buttons}
          <span className="muted small">{r.plays.toLocaleString()} {r.plays === 1 ? 'play' : 'plays'}</span>
          <ReportMapButton mapId={mapId} mapName={mapName} inGame className="btn ghost sm" />
          {/* save the map just played to your lists (ui/mapLists.tsx) */}
          {MAP_PU_ON && <AddToList mapId={mapId} inGame />}
          {!me && <Link to="/account">Sign in to rate maps</Link>}
          {err && <span className="rate-err">{err}</span>}
        </span>
      </span>
    </div>
  );
}
