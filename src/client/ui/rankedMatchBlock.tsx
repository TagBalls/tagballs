/* The ranked block on a match page (pages/Match.tsx; World's answer: server/rankedMatchup.ts rankedBlockOf): the game,
   size and season, both teams facing each other with each person's tier mark, rating before and change (a placement
   game shows no number; a hidden profile shows its name only), "Promoted to Gold" where it happened ("Placed in Gold"
   for a game that ended someone's placement: they had no tier before it), substitutes
   marked "Came in", the edge the match had, and for the signed-in player in it their own line: "Expected 42% to win. Won: +14." */
import type { CSSProperties } from 'react';
import { Flair, Link } from './bits';
import { TEAM_BLUE, TEAM_RED, teamName } from '../../shared/constants';
import { RANKED_GAME_NAME } from '../../shared/ranked';
import { rankedFlairId } from '../../shared/rankedFlairs';
import { rankedTierInfo, rankedTierRank } from '../../shared/rankedTiers';
import type { RankedBlock, RankedBlockPerson, RankedMineLine } from '../../shared/rankedMatch';
import type { MatchPlayer } from '../../shared/matchStats';
import './rankedMatchBlock.css';

const tierOf = (id?: string) => rankedTierInfo(id);
const tierRank = (id?: string) => rankedTierRank(id);
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `-${Math.abs(n)}` : '0');
const GAME_SHORT: Record<string, string> = { capture: 'Capture' };

function Person({ p, name }: { p: RankedBlockPerson; name: string }) {
  const tr = tierOf(p.tier);
  const up = !p.placed && p.tier && p.tierBefore && tierRank(p.tier) > tierRank(p.tierBefore);
  return (
    <li className="mrk-p" data-testid="mrk-person" style={tr ? ({ ['--tier' as string]: tr.color } as CSSProperties) : undefined}>
      {tr ? <Flair id={rankedFlairId(tr.id)} size={22} still /> : <span className="mrk-nomark" aria-hidden="true" />}
      <span className="mrk-name">
        <Link to={`/u/${encodeURIComponent(p.user)}`}>{name}</Link>
        {p.came ? <span className="mrk-came">Came in</span> : null}
        {up && tr ? <span className="mrk-up" data-testid="mrk-promoted">Promoted to {tr.name}</span> : null}
        {p.placed && tr ? <span className="mrk-up" data-testid="mrk-placed">Placed in {tr.name}</span> : null}
      </span>
      {p.placement ? <span className="mrk-num muted">Placement {p.placement.n} of {p.placement.of}</span>
        : p.delta !== undefined && p.before !== undefined ? (
          <span className="mrk-num"><span className="mrk-before">{p.before}</span><b className={p.delta >= 0 ? 'rk-up' : 'rk-down'} data-testid="mrk-delta">{signed(p.delta)}</b></span>
        ) : null}
    </li>
  );
}

export function RankedMatchBlock({ b, mine, players }: { b: RankedBlock; mine?: RankedMineLine; players: MatchPlayer[] }) {
  const nameOf = (user: string) => players.find((x) => x.user === user)?.name || user;
  const side = (s: number) => b.people.filter((p) => p.side === s);
  const fav = b.edge ? (b.edge[0] >= b.edge[1] ? 1 : 2) : 0;
  const favN = b.edge && fav ? b.edge[fav - 1] : 0;
  const res = mine ? (mine.result > 0 ? 'Won' : mine.result < 0 ? 'Lost' : 'Tie') : '';
  const held = mine?.capped !== undefined ? (typeof mine.capped === 'number' ? `No gain on a win: ${mine.capped} wins over them today.` : 'No gain on a win today.') : mine?.covered ? 'Loss costs nothing.' : '';
  return (
    <section className="panel mrk" data-testid="mrk">
      <div className="mrk-head">
        <span className="mrk-title"><Link to="/ranked" data-testid="mrk-ranked">Ranked</Link> · {GAME_SHORT[b.game] ?? RANKED_GAME_NAME[b.game] ?? b.game} {b.size} v {b.size}{b.bots ? <small className="mrk-bots" data-testid="mrk-bots"> ({b.bots === 1 ? '1 bot a side' : `${b.bots} bots a side`})</small> : null} · Season {b.season}</span>
        {b.edge && <span className="mrk-edge" data-testid="mrk-edge">{favN <= 55 ? 'Even match' : `${teamName(fav === 1 ? TEAM_RED : TEAM_BLUE)} favoured ${favN}%`}</span>}
      </div>
      <div className="mrk-sides">
        {[1, 2].map((s) => (
          <ol key={s} className={`mrk-side ${s === 1 ? 'red' : 'blue'}`} data-testid={`mrk-${s === 1 ? 'red' : 'blue'}`}>
            {side(s).map((p) => <Person key={p.user} p={p} name={nameOf(p.user)} />)}
          </ol>
        ))}
      </div>
      {mine && (
        <p className="mrk-mine" data-testid="mrk-mine">
          {mine.exp !== undefined && <>Expected {mine.exp}% to win. </>}
          {mine.delta !== undefined && <>{res}: <b className={mine.delta >= 0 ? 'rk-up' : 'rk-down'}>{signed(mine.delta)}</b>. </>}
          {held}
        </p>
      )}
    </section>
  );
}
