import { useEffect, useRef, useState } from 'react';
import type { GameClient } from '../game/client';
import { TEAM_SPEC } from '../../shared/constants';
import { inCasual, joinerBack, joinerNext, leaveGameTo, leaveLine, useWaitLine } from '../lib/waitLine';
import { cameViaJoiner } from '../lib/joinerStray';
import { groupState } from '../lib/group';
import { isTouch } from '../lib/device';
import { lookClock, useElapsed } from '../lib/lookAlive';
import { clearHangBack, hangBack } from '../lib/hangBack';
import { goHangBack } from '../lib/hangJoin';
import { nextView } from '../lib/nextState';

export function JoinerEnd({ client }: { client: GameClient }) {
  const w = useWaitLine();
  /* (the Hangouts place the line's game was found from, R8: Leave reads "Back to <place>") */
  const [back] = useState(hangBack);
  const [going, setGoing] = useState(false);
  const [err, setErr] = useState('');
  /* (once per game: seated at the end goes back to the pool) */
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const team = client.me?.team ?? TEAM_SPEC;
    if (!cameViaJoiner(client.room?.id) || groupState().code) return;
    if (team !== TEAM_SPEC && team > 0) joinerBack(Date.now());
    /* (sent here by the pool and watching at the end: back in the line too, no floor; already back: as it is) */
    else if (!isTouch() && client.watching?.why !== 'away' && !inCasual()) joinerBack(0);
  }, [client]);
  const r = w.ready?.look ? w.ready : null;
  const inLine = w.want && w.look;
  const waited = useElapsed(w.view?.you?.since, inLine);
  /* (Space: Next game, unless a field or a button has the focus) */
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.code !== 'Space' || e.repeat || el?.closest?.('input, textarea, select, button, a, [contenteditable=true]')) return;
      e.preventDefault();
      joinerNext();
    };
    addEventListener('keydown', down);
    return () => removeEventListener('keydown', down);
  }, []);
  const left = r?.at ? Math.max(1, Math.ceil((r.at - Date.now()) / 1000)) : 0;
  /* (refused for now, too many joins from one network: the wait said plainly, retried by itself, lib/waitLine.ts) */
  /* (Next game pressed: the button and head are the press's state only, lib/nextState.ts; else main's) */
  const nv = nextView(w.next);
  const mainHead = r ? `Game found${left ? ` · ${left}` : ''}` : inLine && w.lookErr ? w.lookErr : inLine ? `Next game · ${lookClock(waited)} in line` : '';
  const head = nv.head ?? mainHead;
  return (
    <>
      {head && <span className="muted end-next-q" data-testid="joiner-end-line" aria-live="polite">{head}</span>}
      <button type="button" className="btn primary" data-testid="joiner-end-next" disabled={nv.disabled} onClick={joinerNext}>{nv.button}</button>
      <button
        type="button"
        className="btn ghost"
        data-testid="joiner-end-leave"
        disabled={going || w.next.s === 'going'}
        onClick={() => {
          void leaveLine({ stop: true });
          /* (found from a Hangouts place: a copy of it, with people in it as Go picks; R8, lib/hangBack.ts) */
          if (back) {
            setGoing(true);
            void goHangBack(back).then((why) => why && (setGoing(false), setErr(why)));
            return;
          }
          clearHangBack();
          leaveGameTo('/');
        }}
      >
        {back ? `Back to ${back.name}` : 'Leave'}
      </button>
      {err && <span className="form-err" role="alert" data-testid="joiner-end-back-err">{err}</span>}
    </>
  );
}
