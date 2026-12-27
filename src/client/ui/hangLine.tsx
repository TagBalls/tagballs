import { useEffect, useState } from 'react';
import { JOINER2_ON } from '../../shared/joinerLive';
import { leaveLine, playBotsNow, startLook, useWaitLine } from '../lib/waitLine';
import { joinRanked, leaveRanked, useRanked } from '../lib/rankedLine';
import { rankedOn } from '../lib/rankedOn';
import { rkBlock, rkIn, rkView } from '../lib/rankedRules';
import { useMe } from '../lib/me';
import { escPlayOf, hangLineOf, type HangSeg } from '../lib/hangLineView';
import { IconPlay } from './icons';
import { PLACE_BY_MAP } from '../../shared/hangoutPlaces';
import { clearHangBack, setHangHere } from '../lib/hangBack';
import { dropParked } from '../lib/placePark';
import './hangLine.css';

/* The game page's part (pages/Play.tsx, once a second as its other checks): in a Hangout room this page is in that place
   (free for the lines; the place kept when a found game moves you, lib/hangBack.ts); in any game the lines did not bring
   you to (not a Casual joiner game, not a ranked game) the kept place is forgotten. `room`: what the page shows now */
export function watchHangRoom(room: () => { mode: string; mapId: string; joiner: boolean; ranked: boolean } | null): () => void {
  const check = () => {
    const r = room();
    if (!r) return setHangHere(null);
    const p = r.mode === 'hang' ? PLACE_BY_MAP[r.mapId] : undefined;
    setHangHere(r.mode === 'hang' ? { id: p?.id ?? '', name: p?.name ?? '' } : null);
    if (r.mode !== 'hang' && !r.joiner && !r.ranked) clearHangBack();
    /* (the game shown turned ranked, a public game going rated at its start: a place kept behind it goes, ranked is
       alone; World drops it too, server/seatKinds.ts rankedArrivals) */
    if (r.mode !== 'hang' && r.ranked) dropParked();
  };
  check();
  const t = setInterval(check, 1000);
  return () => {
    clearInterval(t);
    setHangHere(null);
  };
}

/* a segment's press: get in its line (you stay where you are) or leave it */
const press = (x: HangSeg) => {
  if (x.k === 'casual') void (x.act === 'leave' ? leaveLine({ stop: true }) : startLook('any', { j2: true }));
  else void (x.act === 'leave' ? leaveRanked() : joinRanked());
};

/* a clock redrawn once a second while `on` and the tab is shown */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => !document.hidden && setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return on ? now : Date.now();
}

export function HangLine({ at }: { at: 'place' | 'page' }) {
  const w = useWaitLine();
  const s = useRanked();
  const me = useMe();
  const busy = (w.want && w.look) || !!w.ready?.look || rkIn(s);
  const now = useNow(busy);
  const v = rkView(s, now);
  const segs = hangLineOf(
    { on: JOINER2_ON, want: w.want, look: w.look, since: w.view?.you?.since, ready: w.ready, lookErr: w.lookErr, lost: w.lost, cap: w.view?.you?.cap },
    { on: rankedOn(), may: !!me && !rkBlock(me, s.need, now) && v.k !== 'out', inLine: v.k === 'line', at: s.rk?.s === 'line' ? s.rk.at : null, found: v.k === 'check' || v.k === 'sub' || v.k === 'play', err: s.err },
    now,
  );
  if (!segs.length) return null;
  const any = segs.some((x) => x.state === 'line' || x.state === 'found');
  return (
    <div className={`${at === 'place' ? 'empty-tip ' : ''}hang-line${at === 'page' ? ' on-page' : ''}`} role="group" aria-label={any ? 'In line' : 'Play'} data-testid="hang-line">
      <IconPlay size={13} />
      {segs.map((x) =>
        x.act === 'join' ? (
          <button key={x.k} type="button" className={`btn sm ${x.state === 'error' ? 'ghost' : 'primary'}`} data-testid={`hang-line-${x.k}`} data-state={x.state} title={x.state === 'error' ? 'Try again' : undefined} onClick={() => press(x)}>
            {/* (a verb on the press: "Play Casual", not a lone "Casual"; sweep SW-18) */}
            {x.state === 'error' ? (x.k === 'casual' ? 'Casual' : 'Ranked') : x.state === 'off' ? `Play ${x.text}` : x.text}
          </button>
        ) : (
          <span key={x.k} className={`hl-seg${x.state === 'found' ? ' found' : ''}`} data-testid={`hang-line-${x.k}`} data-state={x.state} aria-live={x.state === 'found' ? 'polite' : undefined}>
            <span className="hl-text">{x.text}</span>
            {x.act === 'leave' && (
              <button type="button" className="hl-x" data-testid={`hang-line-${x.k}-leave`} aria-label={x.k === 'casual' ? 'Leave the Casual line' : 'Leave the ranked line'} title="Leave" onClick={() => press(x)}>
                ×
              </button>
            )}
          </span>
        ),
      )}
      {segs.map((x) => x.state === 'error' && <span key={`${x.k}-e`} className="hl-err" role="alert" data-testid={`hang-line-${x.k}-err`}>{x.text}</span>)}
    </div>
  );
}

/* The Esc menu's Play section (pages/Play.tsx GameMenu): Casual and Ranked as on the chip, a row each; `match`: a ranked,
   cup or scrim game ('ranked' for a ranked one); `people`: seated with another person, any game (lib/hangLineView.ts
   escPlayOf) */
export function EscPlay({ match, people }: { match: boolean | 'ranked'; people?: boolean }) {
  const w = useWaitLine();
  const s = useRanked();
  const me = useMe();
  const busy = (w.want && w.look) || !!w.ready?.look || rkIn(s);
  const now = useNow(busy);
  const v = rkView(s, now);
  const p = escPlayOf(
    { on: JOINER2_ON, want: w.want, look: w.look, since: w.view?.you?.since, ready: w.ready, lookErr: w.lookErr, lost: w.lost, cap: w.view?.you?.cap, block: w.block ?? '' },
    { on: rankedOn(), may: !!me && !rkBlock(me, s.need, now) && v.k !== 'out', inLine: v.k === 'line', at: s.rk?.s === 'line' ? s.rk.at : null, found: v.k === 'check' || v.k === 'sub' || v.k === 'play', err: s.err, match, people },
    now,
  );
  if (!p.segs.length && !p.note) return null;
  return (
    <section className="esc-play" aria-label="Play" data-testid="esc-play">
      <h3>Play</h3>
      {p.segs.map((x) => (
        <div key={x.k} className="esc-play-row" data-testid={`esc-play-${x.k}`} data-state={x.state}>
          <span className={`esc-play-text${x.state === 'error' ? ' err' : ''}`} role={x.state === 'error' ? 'alert' : undefined} aria-live={x.state === 'found' ? 'polite' : undefined}>
            {x.state === 'off' ? (x.k === 'casual' ? 'Casual' : 'Ranked') : x.text}
          </span>
          {x.k === 'casual' && p.bots && <button type="button" className="btn sm ghost" data-testid="esc-play-bots" onClick={() => void playBotsNow()}>Play with bots</button>}
          {x.act === 'join' && <button type="button" className="btn sm primary" data-testid={`esc-play-${x.k}-join`} onClick={() => press(x)}>{x.state === 'error' ? 'Try again' : 'Join'}</button>}
          {x.act === 'leave' && <button type="button" className="btn sm ghost" data-testid={`esc-play-${x.k}-leave`} onClick={() => press(x)}>Leave</button>}
        </div>
      ))}
      {p.note && <p className="esc-play-note" data-testid="esc-play-note">{p.note}</p>}
    </section>
  );
}
