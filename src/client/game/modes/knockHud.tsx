/* Knockout on the game page (shared/knock.ts): the round, the go count, who won the last round, how many are still on,
 the top round winners (teams: red and blue rounds); the end screen's rounds won per player. */
import { useEffect, useReducer } from 'react';
import { TEAM_SPEC, TICK_RATE, teamName, type Team } from '../../../shared/constants';
import { knockWins } from '../../../shared/knock';
import type { ModeResult } from '../../../shared/modes';
import type { GameClient } from '../client';
import { stateTeams, teamIds, teamScore } from '../../../shared/fourTeams';
import './trails.css';

export const KNOCK_TIPS: readonly string[] = ['Roll off the edge and you drop out for the round.', 'Hold Space to go heavy: you shove hard and barely budge.', 'Shift ropes you to a post. It reels you back in.', 'F shoots an arrow that knocks a ball back.', 'Last ball on wins the round.'];

const nameOf = (client: GameClient, id: number) => client.players.get(id)?.name ?? '?';

export function KnockHud({ client }: { client: GameClient }) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const st = client.state.mode;
  const on = st?.k === 'knock' && (client.state.phase === 'playing' || client.state.phase === 'overtime');
  useEffect(() => {
    if (!on) return;
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [on]);
  if (st?.k !== 'knock' || !on || !st.round) return null;
  const now = client.serverTickNow(performance.now());
  const need = knockWins(client.room?.private ? client.room.settings.rules : undefined, !!st.sumo);
  const playing = [...client.players.values()].filter((p) => p.team !== TEAM_SPEC && !p.spare);
  const inNow = playing.filter((p) => !st.out.includes(p.id)).length;
  const go = now < st.start && st.phase === 'go' ? Math.max(1, Math.ceil((st.start - now) / TICK_RATE)) : 0;
  let status: React.ReactNode;
  if (st.phase === 'gap') {
    if (st.teams) status = st.wonTeam ? <><b className={`t${st.wonTeam}`}>{teamName(st.wonTeam as Team)}</b> takes it</> : <>Nobody takes it</>;
    else status = st.won ? <><b className={`t${client.players.get(st.won)?.team ?? 0}`}>{nameOf(client, st.won)}</b> takes it</> : <>Nobody takes it</>;
  } else if (go) status = <>Go in <b className="trails-go" key={go}>{go}</b></>;
  else status = <><b>{inNow}</b> of {playing.length} on</>;
  const top = st.teams ? [] : playing.map((p) => ({ p, w: st.wins[p.id] ?? 0 })).filter((x) => x.w > 0).sort((a, c) => c.w - a.w).slice(0, 3);
  const edging = st.phase === 'go' && !!st.edge && now >= st.edge;
  /* joined mid-round (held out by the server) or dropped: say when you're back, so it doesn't look like spectating */
  const me = client.players.get(client.you);
  const waiting = st.phase === 'go' && !go && !!me && me.team !== TEAM_SPEC && !me.spare && !client.alive;
  return (
    <div className="trails-hud knock-hud" data-testid="mode-status">
      <div className="trails-main">
        <span className="trails-round">{st.last ? 'Final round' : `Round ${st.round}`}</span>
        {st.teams && teamIds(stateTeams(client.state)).map((t) => <span key={t} className={`trails-team t${t}`}>{teamName(t)} <b>{teamScore(client.state, t)}</b></span>)}
        <span className="trails-state">{status}</span>
      </div>
      <div className="trails-sub">
        <span>{st.sumo ? `Sumo · best of ${need * 2 - 1}` : `First to ${need}`}</span>
        {top.map(({ p, w }) => <span key={p.id} className={p.id === client.you ? 'trails-stay' : ''}>{p.name} {w}</span>)}
        {st.wins[client.you] !== undefined && !top.some((x) => x.p.id === client.you) && <span className="trails-stay">You {st.wins[client.you]}</span>}
        {waiting && <span className="trails-stay">You're in next round</span>}
        {edging && <span className="trails-stay">The edge is crumbling</span>}
      </div>
    </div>
  );
}

export function KnockEnd({ client, r }: { client: GameClient; r: Extract<ModeResult, { k: 'knock' }> }) {
  const players = client.end?.players ?? [];
  const rows = players.map((p) => ({ p, w: r.wins[p.id] ?? 0 })).sort((a, b) => b.w - a.w || a.p.team - b.p.team);
  return (
    <div className="mode-end trails-end">
      <p><b>{r.rounds} {r.rounds === 1 ? 'round' : 'rounds'}</b> <span className="muted small">Rounds won, last ball on</span></p>
      <div className="trails-wins">
        {rows.map(({ p, w }) => (
          <span key={p.id} className={`trails-win${r.teams ? ` t${p.team}` : ''}`}>
            <span className="nm">{p.bot ? '🤖 ' : ''}{p.name}</span>
            <b>{w}</b>
          </span>
        ))}
      </div>
    </div>
  );
}
