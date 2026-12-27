/* Light trails on the game page: the round, the go count, who won the last round, how many are still in; the end
 screen's rounds won per player. */
import { useEffect, useReducer } from 'react';
import { TEAM_SPEC, TICK_RATE, teamName, type Team } from '../../../shared/constants';
import { trailWins, type ModeResult } from '../../../shared/modes';
import { trailsStay } from '../../../shared/trails';
import { TFIX, TRAILS_FIX_LIVE } from '../../../shared/trailsFix';
import type { GameClient } from '../client';
import { stateTeams, teamIds, teamScore } from '../../../shared/fourTeams';
import './trails.css';

export const TRAILS_TIPS: readonly string[] = ['Your trail is a wall. Touch any trail and you pop.', 'Your own fresh trail is safe. Turn back into it and you pop.', 'Last ball in wins the round.', 'Cut across someone’s path and make them hit your trail.', ...(TRAILS_FIX_LIVE ? ['You can’t stop. Steer, and keep clear of trails.', 'Late in a round the walls close in. Touch them and you pop.'] : [])];

export function TrailsHud({ client }: { client: GameClient }) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const st = client.state.mode;
  const on = st?.k === 'trails' && (client.state.phase === 'playing' || client.state.phase === 'overtime');
  useEffect(() => {
    if (!on) return;
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [on]);
  if (st?.k !== 'trails' || !on || !st.round) return null;
  const now = client.serverTickNow(performance.now());
  const need = trailWins(client.room?.private ? client.room.settings.rules : undefined);
  const playing = [...client.players.values()].filter((p) => p.team !== TEAM_SPEC && !p.spare);
  const inNow = playing.filter((p) => !st.out.includes(p.id)).length;
  const go = now < st.start && st.phase === 'go' ? Math.max(1, Math.ceil((st.start - now) / TICK_RATE)) : 0;
  let status: React.ReactNode;
  if (st.phase === 'gap') status = st.won ? <><b className={`t${st.won}`}>{teamName(st.won as Team)}</b> takes it</> : <>Nobody takes it</>;
  else if (go) status = <>Go in <b className="trails-go" key={go}>{go}</b></>;
  else status = <><b>{inNow}</b> of {playing.length} in</>;
  /* the closing walls: a count before they move, then a line while they do (shared/trailsFix.ts) */
  const into = now - st.start;
  const walls = !st.fix || st.phase !== 'go' || go ? null : into >= TFIX.closeAt ? 'Walls closing' : into >= TFIX.closeAt - TFIX.warnAhead ? `Walls in ${Math.ceil((TFIX.closeAt - into) / TICK_RATE)}` : null;
  const warned = st.warn?.[client.you] !== undefined;
  return (
    <div className="trails-hud" data-testid="mode-status">
      <div className="trails-main">
        <span className="trails-round">{st.last ? 'Final round' : `Round ${st.round}`}</span>
        {teamIds(stateTeams(client.state)).map((t) => <span key={t} className={`trails-team t${t}`}>{teamName(t)} <b>{teamScore(client.state, t)}</b></span>)}
        <span className="trails-state">{status}</span>
      </div>
      <div className="trails-sub">
        <span>First to {need}</span>
        {st.phase === 'go' && !go && trailsStay(st, now) && <span className="trails-stay">Trails stay now</span>}
        {walls && <span className="trails-stay">{walls}</span>}
        {warned && <span className="trails-warn">Keep moving</span>}
      </div>
    </div>
  );
}

export function TrailsEnd({ client, r }: { client: GameClient; r: Extract<ModeResult, { k: 'trails' }> }) {
  const players = client.end?.players ?? [];
  const rows = players.map((p) => ({ p, w: r.wins[p.id] ?? 0 })).sort((a, b) => b.w - a.w || a.p.team - b.p.team);
  return (
    <div className="mode-end trails-end">
      <p><b>{r.rounds} {r.rounds === 1 ? 'round' : 'rounds'}</b> <span className="muted small">Rounds won, last ball in</span></p>
      <div className="trails-wins">
        {rows.map(({ p, w }) => (
          <span key={p.id} className={`trails-win t${p.team}`}>
            <span className="nm">{p.bot ? '🤖 ' : ''}{p.name}</span>
            <b>{w}</b>
          </span>
        ))}
      </div>
    </div>
  );
}
