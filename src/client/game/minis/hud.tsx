/* Mini-games and Party mode on the game page: the line under the clock (the game writes it on the server), the rule
   card at the start of a round, the party's round chip, and the end screen's places and party standings. */
import { teamName, type Team } from '../../../shared/constants';
import type { ModeResult } from '../../../shared/modes';
import { MINI_BY_ID } from '../../../shared/minis';
import type { PartyView } from '../../../shared/minis/types';
import type { GameClient } from '../client';
import { teamColor } from '../render';
import { DungeonEnd, DungeonHud } from './dungeonHud';
import { BowlingHud } from './bowlingHud';
import { BuilderHud } from './builderHud';
import './minis.css';

const nameOf = (c: GameClient, id: number) => c.end?.players.find((p) => p.id === id)?.name ?? c.players.get(id)?.name ?? 'Someone';
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/* the line under the clock, and in Party mode which round this is */
export function MiniHud({ client }: { client: GameClient }) {
  const st = client.state.mode;
  const party = client.state.party;
  if (st?.k !== 'mini') return party ? <PartyChip round={party.round} rounds={party.rounds} /> : null;
  /* Dungeon and Boss fight: their own HUD (game/minis/dungeonHud.tsx) */
  if (st.id === 'dungeon' || st.id === 'bossfight') return <DungeonHud client={client} />;
  /* Bowling: its score sheet (game/minis/bowlingHud.tsx) */
  if (st.id === 'bowling') return <BowlingHud client={client} party={party ?? undefined} />;
  /* Builder run: the bar, the runner's line and the results card (game/minis/builderHud.tsx) */
  if (st.id === 'builder' && !party) return <BuilderHud client={client} />;
  const line = st.mine?.[client.you] ?? st.hud;
  const mine = st.pts?.[client.you];
  return (
    <div className="mini-hud" data-testid="mini-hud">
      {party && <PartyChip round={party.round} rounds={party.rounds} />}
      {(line || mine !== undefined) && (
        <div className="mini-line">
          {line && <span>{line}</span>}
          {mine !== undefined && <span className="mini-mine">You {mine}</span>}
        </div>
      )}
    </div>
  );
}

function PartyChip({ round, rounds }: { round: number; rounds: number }) {
  return <span className="party-chip">Party · Round {round} of {rounds}</span>;
}

/* the rule card: the game's name and its one line, big, through the countdown */
export function MiniCard({ client }: { client: GameClient }) {
  const def = client.mapDef;
  const m = def?.mode === 'mini' && def.mini ? MINI_BY_ID[def.mini] : undefined;
  if (!m || client.state.phase !== 'countdown') return null;
  return (
    <div className="mini-card" data-testid="mini-card" role="status">
      {client.state.party && <span className="mini-card-k">Round {client.state.party.round} of {client.state.party.rounds}</span>}
      <b>{m.name}</b>
      <span>{m.rule}</span>
      {m.teams && <span className="mini-card-team">Teams</span>}
    </div>
  );
}

/* the end screen: places in this game */
export function MiniEnd({ client, r }: { client: GameClient; r: Extract<ModeResult, { k: 'mini' }> }) {
  const m = MINI_BY_ID[r.id];
  if (r.id === 'dungeon' || r.id === 'bossfight') return <DungeonEnd client={client} />;
  if (!r.rows.length) return null;
  if (r.teams) return <MiniTeamsEnd client={client} r={r} />;
  const pts = r.rows.some((x) => x.pts !== undefined);
  return (
    <div className="mode-end mini-end">
      <table className="mini-table">
        <thead><tr><th>Place</th><th>Player</th>{pts && <th>Points</th>}</tr></thead>
        <tbody>
          {r.rows.slice(0, 12).map((x) => (
            <tr key={x.id} className={x.id === client.you ? 'me' : ''}>
              <td>{x.place ? ordinal(x.place) : ''}</td>
              <td>{nameOf(client, x.id)}</td>
              {pts && <td>{x.pts ?? 0}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {m && <p className="muted small">{m.name}</p>}
    </div>
  );
}

/* a team game's end: each side's players, the winners first, with points where the game keeps them */
function MiniTeamsEnd({ client, r }: { client: GameClient; r: Extract<ModeResult, { k: 'mini' }> }) {
  const teamOf = (id: number) => client.end?.players.find((p) => p.id === id)?.team ?? client.players.get(id)?.team ?? 0;
  /* (4-team games, shared/fourTeams.ts: green and gold too) */
  const sides = [1, 2, 3, 4].map((t) => ({ t, rows: r.rows.filter((x) => teamOf(x.id) === t) })).filter((s) => s.rows.length);
  const best = (s: (typeof sides)[number]) => Math.min(...s.rows.map((x) => x.place ?? 99));
  sides.sort((a, b) => best(a) - best(b));
  const pts = r.rows.some((x) => x.pts !== undefined);
  const tie = sides.length >= 2 && best(sides[0]) === best(sides[1]);
  return (
    <div className="mode-end mini-end mini-teams">
      {sides.map((s, i) => (
        <div key={s.t} className="mini-side">
          <b style={{ color: teamColor(s.t) }}>{teamName(s.t as Team)}{tie ? '' : i === 0 ? ' · won' : ''}</b>
          <ul>
            {s.rows.map((x) => <li key={x.id} className={x.id === client.you ? 'me' : ''}>{nameOf(client, x.id)}{pts && <span className="muted"> {x.pts ?? 0}</span>}</li>)}
          </ul>
        </div>
      ))}
      <p className="muted small mini-teams-name">{MINI_BY_ID[r.id]?.name}</p>
    </div>
  );
}

/* the end screen in Party mode: the standings so far (or final), this round's points, what's next */
export function PartyEnd({ client, p }: { client: GameClient; p: PartyView }) {
  const next = p.next ? MINI_BY_ID[p.next]?.name : undefined;
  return (
    <div className="mode-end party-end" data-testid="party-end">
      <div className="party-end-head">
        <b>{p.final ? 'Final standings' : `After round ${p.round} of ${p.rounds}`}</b>
        {!p.final && next && <span className="muted">Next: {next}</span>}
      </div>
      <table className="mini-table">
        <tbody>
          {p.table.slice(0, 12).map((x, i) => (
            <tr key={x.key} className={x.id === client.you ? 'me' : ''}>
              <td>{ordinal(i + 1)}</td>
              <td><span className="party-dot" style={{ background: teamColor(x.team) }} />{x.bot ? '🤖 ' : ''}{x.name}</td>
              <td className="party-pts">{x.pts}</td>
              <td className="party-last">{x.last ? `+${x.last}` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {p.played.length > 0 && (
        <p className="muted small party-played">{p.played.map((g) => MINI_BY_ID[g.game]?.name ?? g.game).join(' · ')}</p>
      )}
    </div>
  );
}
