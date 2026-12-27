/* 4-team games on the end screen (shared/fourTeams.ts): the teams ranked by points, a compact row each with its
   place, colour, points and players (best first), so four sides read at a glance. */
import { teamName, type Team } from '../../shared/constants';
import { teamsRanked } from '../../shared/fourTeams';
import type { EndResult } from '../../shared/protocol';

const PLACE = ['1st', '2nd', '3rd', '4th'];

export function TeamRanks({ r, you }: { r: EndResult; you: number }) {
  if (!r.teams || r.teams < 3) return null;
  const ranks = teamsRanked(r);
  return (
    <div className="team-ranks" data-testid="team-ranks">
      {ranks.map((x, i) => {
        /* (a tie shares the place above it) */
        const place = i && ranks[i - 1].score === x.score ? ranks.findIndex((y) => y.score === x.score) : i;
        const ps = r.players.filter((p) => p.team === x.team).sort((a, b) => b.stats.score - a.stats.score);
        return (
          <div key={x.team} className={`team-rank t${x.team}${ps.some((p) => p.id === you) ? ' mine' : ''}${x.team === r.winner ? ' won' : ''}`}>
            <span className="tr-place">{PLACE[place]}</span>
            <span className="tr-name">{teamName(x.team as Team)}</span>
            <b className="tr-score">{x.score}</b>
            <span className="tr-players">{ps.map((p) => <span key={p.id} className={p.id === you ? 'me' : undefined}>{p.bot ? '🤖 ' : ''}{p.name}</span>)}</span>
          </div>
        );
      })}
    </div>
  );
}

/* the end screen's header score with 3 or 4 teams: every team's points, best first */
export function EndScoreN({ r }: { r: EndResult }) {
  return (
    <div className="end-score end-score-n" data-testid="end-score-n">
      {teamsRanked(r).map((x, i) => (
        <span key={x.team} className={`t${x.team}`}>
          {i > 0 && <i className="dash">·</i>}
          {x.score}
        </span>
      ))}
    </div>
  );
}
