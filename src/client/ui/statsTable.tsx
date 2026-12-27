import { useState, type ReactNode } from 'react';
import { TEAM_SPEC, teamName, type Team } from '../../shared/constants';
import { teamIds } from '../../shared/fourTeams';
import { nextSort, sortPlayers, statText, statTotal, type StatCol, type StatSort } from '../game/statCols';
import './statsTable.css';

interface StatsPlayer { id: number; team: number; name: string }

export function StatsTable<P extends StatsPlayer>({ players, val, cols, you, name, rowClass, head, who = 'Player', testId }: {
  players: readonly P[];
  /* a player's cell (game/statCols.ts's row layout) */
  val: (id: number, at: number) => number;
  cols: readonly StatCol[];
  /* your id: your row is marked */
  you: number;
  /* the name cell's contents */
  name: (p: P) => ReactNode;
  /* more classes for a row (muted, gone, ally) */
  rowClass?: (p: P) => string;
  head?: ReactNode;
  /* the first column's name (a profile's per-mode table: Mode) */
  who?: string;
  testId?: string;
}) {
  const [sort, setSort] = useState<StatSort | null>(null);
  const rows = sortPlayers(players, val, cols, sort);
  /* (4-team games: a total for every team with players) */
  const teams = (teamIds(Math.max(2, ...players.map((p) => p.team))) as Team[]).filter((t) => players.some((p) => p.team === t));
  /* the best in each counting column, lit */
  const top = new Map<number, number>();
  for (const c of cols) {
    if (c.sum !== 'rate' && c.sum !== 'count') continue;
    const m = Math.max(0, ...players.map((p) => val(p.id, c.at)));
    if (m > 0) top.set(c.at, m);
  }
  const ariaSort = (key: string) => (sort?.key === key ? (sort.asc ? 'ascending' : 'descending') : key === 'score' && !sort ? 'descending' : undefined);
  const click = (key: string) => setSort((s) => nextSort(s, key));
  return (
    <div className="sb-scroll one-table freeze stats-tbl" data-testid={testId}>
      <table className="sb-table">
        <thead>
          <tr>
            <th className="sb-who-h" scope="col" aria-sort={ariaSort('name')}>
              <button type="button" className="st-sort" title={`${who}: click to sort by name`} onClick={() => click('name')}>{who}</button>
              {head}
            </th>
            {cols.map((c) => (
              <th key={c.key} scope="col" className={`c-${c.key}${c.tint ? ` tint-${c.tint}` : ''}${sort?.key === c.key ? ' sorted' : ''}`} aria-sort={ariaSort(c.key)} data-col={c.key}>
                <button type="button" className="st-sort" title={`${c.full}. Click to sort`} aria-label={c.full.split(':')[0]} onClick={() => click(c.key)}>{c.label}</button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id} className={[`t${p.team}`, p.id === you ? 'me' : '', rowClass?.(p) ?? ''].filter(Boolean).join(' ')} aria-current={p.id === you ? 'true' : undefined} data-pid={p.id}>
              <td className="sb-who">{name(p)}</td>
              {cols.map((c) => {
                const v = val(p.id, c.at);
                const cls = [c.tint ? `tint-${c.tint}` : '', top.get(c.at) === v ? 'sb-top' : '', c.fmt === 'ping' && v >= 0 ? `ping-v ${v < 80 ? 'good' : v < 150 ? 'ok' : 'bad'}` : ''].filter(Boolean).join(' ');
                return <td key={c.key} className={cls || undefined}>{statText(c, v)}</td>;
              })}
            </tr>
          ))}
        </tbody>
        {players.length > 1 && teams.length > 0 && (
          <tfoot>
            {teams.map((team) => {
              const mine = players.filter((p) => p.team === team);
              return (
                <tr key={team} className={`sb-total t${team}`}>
                  <td>{team === TEAM_SPEC ? '' : teamName(team)}</td>
                  {cols.map((c) => {
                    const v = statTotal(c, mine.map((p) => val(p.id, c.at)));
                    return <td key={c.key}>{v === null ? '' : statText(c, v)}</td>;
                  })}
                </tr>
              );
            })}
          </tfoot>
        )}
      </table>
    </div>
  );
}
