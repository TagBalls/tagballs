/* Reach the goal on the game page (shared/goal.ts): under the score your clock, the time left, the clear condition
 (crossed out once broken) and your coins; a big countdown in the last 10 s; a card with the rules at the start; your
 finish big for a moment; and the end screen's times. Everyone's finish time comes up as a toast (Play.tsx). */
import { useEffect, useReducer, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BIG_CLOCK_TICKS, BROKE, clearLine, goalClock, secsLabel, type GoalResult, type GoalState } from '../../../shared/goal';
import { TEAM_SPEC, TICK_RATE } from '../../../shared/constants';
import type { GameClient } from '../client';
import './goal.css';

export const GOAL_TIPS: readonly string[] = ['Touch the checkered goal to beat the map.', 'Your time starts when you move.', 'Beat the ghost: it’s the best run so far.'];

/* the big pieces (the rules card, the last 10 s, your finish) go on the game's own box, over the field: the HUD row
   they come from is moved about (a transform), which would carry them with it */
const onField = (node: ReactNode) => (typeof document !== 'undefined' ? createPortal(node, document.querySelector('.play') ?? document.body) : null);

/* how long the rules card stays up once play starts */
const CARD_TICKS = 4 * TICK_RATE;
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/* the rules in a line: how it's won, the time to finish, the clear condition */
function rulesOf(st: GoalState) {
  return [st.style ? 'First to the goal wins' : 'Reach the goal', st.lim ? `${secsLabel(Math.round(st.lim / TICK_RATE))} to finish` : null, clearLine(st)].filter(Boolean) as string[];
}

export function GoalHud({ client }: { client: GameClient }) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const st = client.state.mode?.k === 'goal' ? client.state.mode : undefined;
  const live = !!st?.go && client.state.phase !== 'ended';
  useEffect(() => {
    if (!live) return;
    const id = setInterval(tick, 50);
    return () => clearInterval(id);
  }, [live]);
  if (!st) return null;
  
  const rules = rulesOf(st);
  /* (a warmup is practice: the live HUD, Play here included) */
  if (!st.go || client.state.phase === 'countdown') {
    return (
      <>
        <div className="mode-status goal" data-testid="goal-hud"><div className="goal-main"><b className="goal-name">{rules[0]}</b></div></div>
        {onField(<div className="goal-card" data-testid="goal-card" role="status">{rules.map((x, i) => <span key={i}>{x}</span>)}</div>)}
      </>
    );
  }
  const now = client.serverTickNow(performance.now());
  const me = client.me;
  const r = st.runs.find((x) => x.id === client.you);
  /* (the card gives way to your finish and the last 10 s) */
  const card = now - st.go < CARD_TICKS && r?.fin === undefined && !(st.lim && st.lim - (st.style ? now - st.go : r && !r.w ? now - r.at : 0) < BIG_CLOCK_TICKS) && onField(<div className="goal-card" data-testid="goal-card" role="status">{rules.map((x, i) => <span key={i}>{x}</span>)}</div>);
  if (!r || !me || me.team === TEAM_SPEC) {
    const best = [...st.runs].filter((x) => x.best !== undefined).sort((a, b) => a.best! - b.best!)[0];
    const p = best ? client.players.get(best.id) : undefined;
    return <div className="mode-status goal" data-testid="goal-hud"><div className="goal-main">{p ? <span>Best <b>{p.name}</b> {goalClock(best!.best!)}</span> : <b className="goal-name">{rules[0]}</b>}</div></div>;
  }
  const won = st.won !== undefined;
  /* your attempt's clock: from your first move (on your own) or the gun (first to finish); held at a finish */
  const justDone = r.fin !== undefined;
  const k = justDone ? r.last ?? 0 : r.w ? 0 : Math.max(0, now - r.at);
  const left = st.lim && !justDone && !won ? Math.max(0, st.lim - (st.style ? now - st.go : k)) : null;
  const big = left !== null && left < BIG_CLOCK_TICKS && (st.style === 1 || !r.w);
  const cond = clearLine(st);
  const coinsLeft = st.coins > 0;
  const got = r.c?.length ?? 0;
  const winner = won ? client.players.get(st.won!) : undefined;
  return (
    <>
      <div className={`mode-status goal${justDone ? ' done' : ''}`} data-testid="goal-hud">
        <div className="goal-main">
          {justDone ? <span className="goal-name">Finished</span> : r.w ? <span className="goal-name">Move to start</span> : null}
          <b className="goal-time" data-testid="goal-time">{goalClock(k)}</b>
          {left !== null && <span className={`goal-left${big ? ' hurry' : ''}`} data-testid="goal-left">{Math.ceil(left / TICK_RATE)} s left</span>}
        </div>
        {(cond || coinsLeft || r.best !== undefined || winner) && (
          <div className="goal-sub">
            {cond && <span className={`goal-cond${r.bad ? ' bad' : ''}`} data-testid="goal-cond">{r.bad ? `${BROKE[r.bad]}${st.style ? '' : '. R starts over'}` : cond}</span>}
            {coinsLeft && <span className={`goal-coins${got >= st.coins ? ' all' : ''}`} data-testid="goal-coins"><i />{got}/{st.coins}</span>}
            {r.best !== undefined && <span>Best <b>{goalClock(r.best)}</b></span>}
            {winner && <span><b>{winner.name}</b> won</span>}
          </div>
        )}
      </div>
      {big && onField(<div className="goal-big" data-testid="goal-big" aria-live="assertive">{Math.ceil(left! / TICK_RATE)}</div>)}
      {justDone && now - r.fin! < 2 * TICK_RATE && onField(
        <div className="goal-finish" data-testid="goal-finish" role="status">
          <span>{st.style ? (st.won === client.you ? 'You win' : 'Finished') : r.best === r.last && (r.n ?? 0) > 1 ? 'New best' : 'Finished'}</span>
          <b>{goalClock(r.last ?? 0)}</b>
        </div>
      )}
      {card}
    </>
  );
}

export function GoalEnd({ client, r }: { client: GameClient; r: GoalResult }) {
  const player = (id: number) => client.end?.players.find((p) => p.id === id) ?? client.players.get(id);
  if (!r.rows.length) return null;
  
  return (
    <div className="mode-end goal-end">
      <table className="race-table">
        <thead><tr><th>Place</th><th>Player</th><th>Best</th>{r.style === 0 && <th>Finishes</th>}</tr></thead>
        <tbody>
          {r.rows.map((row) => {
            const p = player(row.id);
            return (
              <tr key={row.id} className={row.id === client.you ? 'you' : ''}>
                <td className="race-pos">{row.place ? ordinal(row.place) : 'DNF'}</td>
                <td><span className={`t${p?.team ?? 0}`}>{p?.bot ? '🤖 ' : ''}{p?.name ?? 'Someone'}</span></td>
                <td className="race-num">{row.best !== undefined ? goalClock(row.best) : '·'}</td>
                {r.style === 0 && <td className="race-num">{row.n ?? 0}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
