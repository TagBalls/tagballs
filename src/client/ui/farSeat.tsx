/* Farther server first: the line in a game
   seated on a farther server because yours has none up (FarLine: game/client.ts far, from the site's goto), and the
   waiting screen Play shows first when that farther server is past the bar (NearWaitScreen). */
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/t/game';
import type { GameClient } from '../game/client';
import { DEDICATED_CITY } from '../../shared/status';
import { REGION_LABEL } from '../lib/settings';
import { watchNear, type NearWait } from '../lib/nearWait';
import { cleanWakes, farMoveUrl, farStarting } from '../lib/nearWaitRule';
import { api } from '../lib/api';
import { cleanHostViews } from '../../shared/hostsView';
import { TEAM_SPEC } from '../../shared/constants';
import './farSeat.css';

const cityOf = (r: string) => DEDICATED_CITY[r] ?? REGION_LABEL[r] ?? r;

/* the far seat's line: where you play and your region's server starting, with about how long; once that server takes
   rooms, that it is ready and your next game uses it; at the game's end, the move there in a few seconds, with Stay
   here. Looks at GET /api/hosts at once and every 15 s while the server
   starts. */
const LOOK_MS = 15_000;
/* the end screen's seconds before the next game moves to your region's server */
const MOVE_S = 10;
/* a room the move may leave: a public Quick Play room (not a custom game, cup, scrim or sandbox), as New players */
const movable = (c: GameClient) => !!c.room && !c.room.private && !c.room.cup && !c.room.scrim && !c.room.sandbox && c.room.id.startsWith('pub-');

export function FarLine({ client }: { client: GameClient }) {
  const f = client.far;
  const [shut, setShut] = useState(false);
  const [view, setView] = useState(() => ({ ready: false, starting: !!f?.starting, eta: f?.eta ?? 6 }));
  /* (the phase and the move's countdown, once a second while the line shows: Play doesn't render for them) */
  const [, setNow] = useState(0);
  const endedAt = useRef<number | null>(null);
  const home = f?.home ?? '';
  useEffect(() => {
    if (!home || shut || view.ready) return;
    let live = true;
    const look = () =>
      api<{ hosts?: unknown; wake?: unknown }>('/hosts')
        .then((r) => {
          if (!live) return;
          if (cleanHostViews(r.hosts).some((h) => h.region === home && h.up && !h.full)) return setView((v) => ({ ...v, ready: true }));
          /* (the region-wide wake says starting only for whoever may wake it: this player's is the match's, nearWaitRule) */
          const w = cleanWakes(r.wake).find((x) => x.region === home);
          if (w) setView((v) => ({ ...v, starting: farStarting(!!f?.starting, w), eta: w.eta }));
        })
        .catch(() => {});
    void look();
    const id = setInterval(look, LOOK_MS);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [home, shut, view.ready]);
  useEffect(() => {
    if (shut) return;
    const id = setInterval(() => setNow((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [shut]);
  const ended = client.state.phase === 'ended';
  if (!ended) endedAt.current = null;
  else endedAt.current ??= Date.now();
  const moving = view.ready && ended && movable(client) && !!client.me && client.me.team !== TEAM_SPEC;
  const left = moving ? Math.max(0, MOVE_S - Math.floor((Date.now() - endedAt.current!) / 1000)) : MOVE_S;
  useEffect(() => {
    if (moving && left === 0 && !shut && client.room) location.assign(farMoveUrl(client.room.id, home));
  }, [moving, left, shut]);
  if (!f || shut || (ended && !moving)) return null;
  const at = cityOf(f.at);
  const text = moving
    ? t('game.farSeat.moving', { city: cityOf(home), n: left })
    : view.ready
      ? t('game.farSeat.ready')
      : view.starting
        ? t('game.farSeat.startingEta', { city: at, n: view.eta })
        : t('game.farSeat.nearest', { city: at });
  return (
    <div className={`far-line${view.ready ? ' ready' : ''}`} role="status" aria-live="polite" data-testid="far-line" data-state={moving ? 'moving' : view.ready ? 'ready' : view.starting ? 'starting' : 'nearest'}>
      <span>{text}</span>
      {moving && <button type="button" className="btn sm far-line-stay" data-testid="far-line-stay" onClick={() => setShut(true)}>{t('game.farSeat.stay')}</button>}
      <button className="far-line-x" aria-label={t('game.farSeat.close')} onClick={() => setShut(true)}>×</button>
    </div>
  );
}

/* Your region's server starting, about how long, and Play now on the farther one (always there) */
export function NearWaitScreen({ wait, onGo }: { wait: NearWait; onGo: () => void }) {
  const [eta, setEta] = useState(wait.eta);
  useEffect(() => watchNear(wait.home, onGo, setEta), [wait.home]);
  return (
    <div className="near-wait" role="dialog" aria-labelledby="near-wait-title" data-testid="near-wait">
      <h2 id="near-wait-title">{t('game.nearWait.title', { city: cityOf(wait.home) })}</h2>
      <p className="muted">{t('game.nearWait.eta', { n: eta })}</p>
      <button className="btn primary" data-testid="near-wait-go" onClick={onGo}>{t('game.nearWait.playNow', { city: cityOf(wait.far), ms: wait.farMs })}</button>
    </div>
  );
}
