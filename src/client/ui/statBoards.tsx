/* The Leaders page's Stats board: a leaderboard per stat (server/matchStats.ts statLeaders), total or per minute,
   over the page's period. Ranked games only, like the other boards. */
import { useEffect, useRef, useState } from 'react';
import { api, shownName } from '../lib/api';
import { Flair, fmtDuration, Link } from './bits';
import { PlusMark } from './storebits';
import { BOARD_STATS, type BoardStat } from '../../shared/matchStats';
import { TICK_RATE } from '../../shared/constants';
import './stats.css';

import { Pager, usePage } from './pager';
import { PER, pageOf, type PageInfo } from '../../shared/paging';
import { PickMenu } from './pickMenu';
import { boardMinOf } from '../../shared/boardMin';
import { FloorYouRow, floorNote, type FloorYou } from './boardFloor';

interface Row { name: string; displayName: string | null; flair: string | null; plus: number; value: number; total: number; games: number; play: number }
const KEY = 'tagballs.statBoard';

function firstPick(): { stat: BoardStat; per: boolean } {
  const q = new URLSearchParams(location.search);
  let saved: { stat?: string; per?: boolean } = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
  } catch {
    /* private window */
  }
  const s = q.get('stat') ?? saved.stat;
  return { stat: BOARD_STATS.some((b) => b[0] === s) ? (s as BoardStat) : 'assists', per: q.has('per') ? q.get('per') === 'min' : !!saved.per };
}

export function StatBoards({ period }: { period: string }) {
  const [pick] = useState(firstPick);
  const [stat, setStat] = useState<BoardStat>(pick.stat);
  const [per, setPer] = useState(pick.per);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [min, setMin] = useState(30);
  /* your games under the all-time floor (shared/boardMin.ts), signed in */
  const [you, setYou] = useState<FloorYou | null>(null);
  const [err, setErr] = useState('');
  /* 50 a page from the server (boardPages.ts); a new stat, count or period: page 1 */
  const top = useRef<HTMLDivElement>(null);
  const key = `${stat}|${per}|${period}`;
  const [page, setPage] = usePage({ reset: key, anchor: top });
  const [info, setInfo] = useState<PageInfo>(() => pageOf(0, 1, PER.board));
  const shownKey = useRef('');
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    q.set('stat', stat);
    if (per) q.set('per', 'min');
    else q.delete('per');
    history.replaceState(history.state, '', `${location.pathname}?${q}`);
    try {
      localStorage.setItem(KEY, JSON.stringify({ stat, per }));
    } catch {
      /* private window */
    }
    if (shownKey.current !== key) (setRows(null), setYou(null));
    setErr('');
    let live = true;
    api<{ rows: Row[]; min: number; total: number; page: number; per: number; you?: FloorYou }>(`/stats/leaders?stat=${stat}&period=${period}${per ? '&per=min' : ''}&page=${page}`)
      .then((r) => {
        if (!live) return;
        shownKey.current = key;
        setRows(r.rows);
        setMin(r.min);
        setYou(r.you ?? null);
        setInfo(pageOf(r.total, r.page, r.per));
      })
      .catch((e) => { if (live) (setErr(e.message), setRows([])); });
    return () => {
      live = false;
    };
  }, [stat, per, period, page]);
  const ticks = BOARD_STATS.find((b) => b[0] === stat)?.[2] === 't';
  const label = BOARD_STATS.find((b) => b[0] === stat)?.[1] ?? stat;
  /* the fewest games this board takes: all time only */
  const floor = boardMinOf(stat, period);
  const need = [...(floor > 0 ? [`${floor.toLocaleString('en')} games`] : []), ...(per ? [`${min} minutes played`] : [])];
  const fmt = (v: number) => (per ? (ticks ? `${(v / TICK_RATE).toFixed(1)}s` : v.toFixed(2)) : ticks ? fmtDuration(v) : v.toLocaleString());
  return (
    <>
      { }
      <div className="sb-stat-picks">
        <PickMenu label="Stat" value={stat} options={BOARD_STATS.map(([k, l]) => [k, l] as const)} onPick={setStat} testid="sb-stat" align="left" />
        <div className="seg sb-count" role="tablist" aria-label="Count">
          <button role="tab" aria-selected={!per} className={!per ? 'on' : ''} onClick={() => setPer(false)}>Total</button>
          <button role="tab" aria-selected={per} className={per ? 'on' : ''} onClick={() => setPer(true)}>Per minute</button>
        </div>
      </div>
      {err && <div className="form-err" style={{ marginBottom: 16 }}>{err}</div>}
      {rows === null ? (
        <div className="skel" style={{ height: 320 }} />
      ) : rows.length === 0 ? (
        <div className="panel st-panel st-empty"><p className="muted">Nobody yet{need.length ? ` with ${need.join(' and ')}` : ''}.</p></div>
      ) : (
        <div className="panel board" ref={top}>
          <table className="leaders">
            <thead>
              <tr><th>#</th><th>Player</th><th className="num hide-sm">Games</th>{per && <th className="num hide-sm">Total</th>}<th className="val">{label}{per ? ' a min' : ''}</th></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.name}>
                  <td className="rank">{info.from + i + 1}</td>
                  <td>
                    <Link to={`/u/${encodeURIComponent(r.name)}?tab=stats`} title={`@${r.name}`} className="leader-name">
                      <Flair id={r.flair} size={16} />
                      <span className="leader-names"><span>{!!r.plus && <><PlusMark /> </>}{shownName(r)}</span>{r.displayName && <span className="handle">@{r.name}</span>}</span>
                    </Link>
                  </td>
                  <td className="num hide-sm">{r.games}</td>
                  {per && <td className="num hide-sm">{ticks ? fmtDuration(r.total) : r.total.toLocaleString()}</td>}
                  <td className="val"><span className="lb-val">{fmt(r.value)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager info={info} onPage={setPage} label="Stat board pages" testId="statboard-pager" />
      <FloorYouRow you={you} />
      <p className="muted small" style={{ marginTop: 14 }} data-testid="sb-note">Ranked games only. {floor > 0 ? `${floorNote(floor)} ` : ''}{per ? `Per minute needs ${min} minutes played in the period.` : 'Games with at least two people count. Bots don’t.'}</p>
    </>
  );
}
