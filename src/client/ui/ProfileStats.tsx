/* (its rules from styles.css: first-load CSS split) */
import './ProfileStats.styles.css';

import { STAT_ROWS, cellText, type PeriodCol } from './profileStatRows';

type Window = Record<string, number>;
export interface StatWindows { today?: Window; week?: Window; month?: Window; all: Window; rolling: Window; best?: Window }

/* (Best R300 set apart; the rates and All time marked) */
const cls = (c: PeriodCol) => [c.best ? 'best-col' : '', c.kind !== 'total' ? 'rate-col' : '', c.key === 'all' ? 'all-col' : ''].filter(Boolean).join(' ') || undefined;
const shortDate = (t: number) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
/* the best run's dates, for its column's tooltip */
export const bestTip = (w?: Window) => (w?.games ? `Your best ${w.games} games in a row, ${shortDate(w.from)} to ${shortDate(w.to)}` : 'Your best 300 games in a row');

/* head: the heading's line (its title); note: quiet lines under the table */
export function ProfileStats({ cols, hm, head, note }: { cols: PeriodCol[]; hm: (secs: number) => string; head?: React.ReactNode; note?: React.ReactNode }) {
  return (
    <section className="panel profile-stats" data-testid="profile-stats">
      {head}
      <div className="profile-stats-scroll freeze" data-testid="profile-stats-table">
        <table className="stats">
          <thead>
            <tr>
              <th scope="col" aria-label="Stat" />
              {cols.map((c) => <th key={c.key} scope="col" data-col={c.key} className={cls(c)} title={c.title}>{c.label}{c.kind === 'total' && null}</th>)}
            </tr>
          </thead>
          <tbody>
            {STAT_ROWS.map((r) => (
              <tr key={r.key} data-stat={r.key}>
                <th scope="row" title={r.tip}>{r.label}</th>
                {cols.map((c) => <td key={c.key} data-col={c.key} className={cls(c)}>{cellText(r, c, hm)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {note}
    </section>
  );
}
