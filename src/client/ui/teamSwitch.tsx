/* Switching teams mid-game (rules in shared/teamSwitch.ts; the server has the final say and answers a refused switch
   with its reason). The scoreboard's Switch teams button, its other team's name and the `switchTeam` key all go
   through here. */
import { TEAM_SPEC, TICK_RATE, otherTeam, teamName } from '../../shared/constants';
import { aloneIn, helps, switchProblem } from '../../shared/teamSwitch';
import { stateTeams, teamIds, teamScore } from '../../shared/fourTeams';
import type { ReactNode } from 'react';
import type { GameClient } from '../game/client';

/* when your last switch went through (performance.now), for the cooldown */
let lastSwitchAt = -1e9;
/* the game you were credited with a help switch in (its clock's end tick; help only happens while playing): only one
   a game, so the hint stays off after that. The server has the final say. */
let helpedIn: number | null = null;
export const noteSwitched = (help?: boolean, game?: number) => {
  lastSwitchAt = performance.now();
  if (help && game !== undefined) helpedIn = game;
};

function switchNow(client: GameClient) {
  const me = client.me, room = client.room, st = client.state;
  const nt = stateTeams(st);
  if (!me || !room || me.team === TEAM_SPEC || me.team > nt || room.cup || room.scrim || st.endless) return null;
  const live = st.phase === 'countdown' || st.phase === 'playing' || st.phase === 'overtime';
  if (!live && st.phase !== 'warmup') return null;
  const alone = aloneIn(client.players.values(), client.you);
  const rule = room.private ? room.settings.switching ?? 'fair' : 'fair';
  if (rule === 'off' && !alone) return null;
  const people = (t: number) => [...client.players.values()].filter((p) => p.team === t && !p.bot && !p.spare).length;
  /* (4-team games: to the team with the fewest people, then the fewest points) */
  const to = nt > 2 ? teamIds(nt).filter((t) => t !== me.team).sort((a, b) => people(a) - people(b) || teamScore(st, a) - teamScore(st, b) || a - b)[0] : otherTeam(me.team);
  /* (before the game: any free seat, as the server sees it) */
  if (!live) return { to, why: people(to) >= room.settings.teamSize ? `${teamName(to)} is full` : '', help: false };
  const v = {
    rule, to, mine: people(me.team), theirs: people(to), teamSize: room.settings.teamSize, score: st.score,
    carrying: st.flags.some((f) => f.carrier === client.you), since: Math.round(((performance.now() - lastSwitchAt) / 1000) * TICK_RATE),
    spent: helpedIn !== null && helpedIn === st.phaseEnds, alone,
    ...(nt > 2 ? { all: [0, ...teamIds(nt).map((t) => teamScore(st, t))], from: me.team } : {}),
  };
  const why = switchProblem(v);
  return { to, why, help: !why && helps(v) };
}

/* the key: ask even when it looks refused, so the server's reason shows */
export function trySwitch(client: GameClient) {
  const s = switchNow(client);
  if (s) client.send({ t: 'team', team: s.to });
}

/* the scoreboard's Switch teams (the Tab board and the Esc board alike): always there while a switch could be allowed,
   greyed out with the reason on hover while the fair rule says no */
export function SwitchTeam({ client }: { client: GameClient }) {
  const s = switchNow(client);
  if (!s) return null;
  return (
    <div className="skip-map">
      <span className={s.why ? 'has-tip' : undefined} data-tip={s.why || undefined}>
        <button className="btn sm ghost" data-testid="switch-team" disabled={!!s.why} aria-label={s.why ? `Switch teams: ${s.why}` : `Switch to ${teamName(s.to)}`} onClick={() => client.send({ t: 'team', team: s.to })}>
          Switch teams
        </button>
      </span>
      {s.help && <span className="muted small">Bonus XP, no loss</span>}
    </div>
  );
}

/* a team's name and score at the top of the scoreboard: the other team's is a button that switches to it, as Switch
   teams does (greyed out the same way) */
export function TeamHead({ client, team, className, children }: { client: GameClient; team: number; className: string; children: ReactNode }) {
  const s = switchNow(client);
  if (!s || s.to !== team) return <span className={className}>{children}</span>;
  return (
    <button type="button" className={`${className} sb-team-go${s.why ? ' has-tip' : ''}`} data-testid="switch-team-head" data-tip={s.why || undefined} aria-disabled={!!s.why || undefined} aria-label={s.why ? `Switch teams: ${s.why}` : `Switch to ${teamName(team)}`} title={s.why ? undefined : `Switch to ${teamName(team)}`} onClick={() => !s.why && client.send({ t: 'team', team })}>
      {children}
    </button>
  );
}
