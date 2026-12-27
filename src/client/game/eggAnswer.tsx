/* Eggball overtime's answer and the Raptor Boat moment on the game page. The state's egg.ot, sent only by a room that plays it (feat egg-answer): {ans: the team answering (0: next
   score), ends: the tick its clock ends (0: the kickoff, not running yet), ties, cap}. An older room sends none and the
   page shows plain overtime as before.
   - The banner under the egg's status line: "Answer: Raptor Boat to stay alive" with the clock (the answering team),
     "Blue needs a Raptor Boat to stay alive" (everyone else), or overtime's next score line. Its clock redraws 5 times a
     second only while an answer is on.
   - The end zone the answer must be caught in, marked on the field (eggBoatArt.ts; not on Low).
   - A Raptor Boat: High, the moment on the field (its path, the wall's flash, the burst), the popup and its sound; Medium,
     the popup and the sound; Low, the toast line only.
   - The music lifts a little (music.ts setMusicLift) while an answer is on. */
import { useEffect, useReducer } from 'react';
import { TEAM_SPEC, TICK_RATE } from '../../shared/constants';
import { goalZoneTeam } from '../../shared/map';
import type { GameClient } from './client';
import { answerMarkOf, drawAnswerZone, drawRaptorFx, noteFlight, raptorFxNow, startRaptorFx, type AnswerMark } from './eggBoatArt';
import { setMusicLift } from './music';
import { teamColor } from './render';
import { sfx } from './sound';
import { t } from '../../i18n/t/game';

interface EggOtView {
  ans: number;
  ends: number;
  ties: number;
  cap: number;
}

/* the answer rule's state, when this overtime plays it */
export function eggOt(c: GameClient): EggOtView | undefined {
  const ot = (c.state.egg as { ot?: EggOtView } | undefined)?.ot;
  return c.state.phase === 'overtime' && ot && typeof ot.ans === 'number' ? ot : undefined;
}

export type Quality = 'high' | 'medium' | 'low';

/* the end zone the answering team must catch its Raptor Boat in: made once a map and team */
let markKey = '';
let mark: AnswerMark | undefined;
export function answerMark(c: GameClient): AnswerMark | undefined {
  const ot = eggOt(c);
  if (!ot?.ans || !c.map) return undefined;
  const color = teamColor(ot.ans);
  const key = `${c.map.def.id ?? c.map.def.name}:${ot.ans}:${color}`;
  if (key !== markKey) {
    const want = goalZoneTeam(c.map.def, ot.ans as 1 | 2);
    const cells = c.map.features.filter((f) => f.type === 'endzone' && f.team === want).map((f) => ({ x: f.x, y: f.y }));
    mark = cells.length ? answerMarkOf(cells, color) : undefined;
    markKey = key;
  }
  return mark;
}

/* a Raptor Boat was caught (the egg event 'bank': id the catcher, by the thrower): its popup, toast, sound and moment */
export function raptorBoat(
  c: GameClient,
  ev: { id: number; by?: number },
  h: { toast: (parts: (string | { id: number })[], team: number, kind?: 'pops', event?: boolean) => void; callout: (text: string, id: number, by?: number) => void },
  quality: Quality,
  at?: { x: number; y: number },
) {
  const team = c.teamOf(ev.id);
  /* (in overtime it counts what levels the game, not always 2) */
  const ot = c.state.phase === 'overtime';
  const names = { by: { id: ev.by ?? 0 }, to: { id: ev.id } };
  if (ev.by) h.toast((ot ? t.rich('game.eggOt.toastOt', names, {}) : t.rich('game.eggOt.toast', names, {})) as (string | { id: number })[], team, undefined, true);
  if (quality === 'low') return;
  h.callout(ot ? t('game.eggOt.calloutOt') : t('game.eggOt.callout'), ev.id, ev.by);
  sfx.raptorBoat();
  if (quality === 'high' && at) startRaptorFx(at, teamColor(team), performance.now());
}

/* The banner under the status line while overtime plays the answer rule. */
export function EggAnswerBanner({ client }: { client: GameClient }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const ot = eggOt(client);
  const answering = !!ot?.ans;
  useEffect(() => {
    if (!answering) return;
    const id = setInterval(redraw, 200);
    return () => clearInterval(id);
  }, [answering]);
  useEffect(() => {
    setMusicLift(answering);
    return () => setMusicLift(false);
  }, [answering]);
  if (!ot) return null;
  if (!ot.ans) {
    return (
      <div className="egg-ot-banner next" data-testid="egg-ot-banner">
        {ot.ties >= ot.cap ? t('game.eggOt.nextWins') : t('game.eggOt.nextLeads')}
      </div>
    );
  }
  const mine = client.me?.team === ot.ans && client.me?.team !== TEAM_SPEC;
  const left = ot.ends ? Math.max(0, Math.ceil((ot.ends - client.serverTickNow(performance.now())) / TICK_RATE)) : 0;
  return (
    <div className={`egg-ot-banner answer${left > 0 && left <= 5 ? ' hurry' : ''}`} style={{ ['--team' as string]: teamColor(ot.ans) }} data-testid="egg-ot-banner">
      <span>{mine ? t('game.eggOt.answerYou') : t('game.eggOt.answerThem', { team: ot.ans === 1 ? 'red' : 'blue' })}</span>
      {!!ot.ends && <b className="egg-ot-clock">{t('game.eggOt.left', { n: left })}</b>}
    </div>
  );
}

if (import.meta.env.DEV && typeof window !== 'undefined') (window as { __eggBoat?: unknown }).__eggBoat = { noteFlight, startRaptorFx, raptorFxNow, drawRaptorFx, drawAnswerZone, answerMarkOf };
