/* A map's stats (/stats/map/<id>, server/matchStats.ts mapStats): games, wins by side, caps a game, fastest caps,
   the best players per game and the latest games. */
/* (its rules from styles.css: first-load CSS split) */
import './MapStats.styles.css';
import { useEffect, useState } from 'react';
import { api, shownName } from '../lib/api';
import { Flair, fmtDuration, Link } from '../ui/bits';
import { IconTrophy } from '../ui/icons';
import { MODE_LABEL, type MapMode } from '../../shared/map';
import { TICK_RATE } from '../../shared/constants';
import '../ui/stats.css';

interface Leader { name: string; displayName: string | null; flair: string | null; games: number; value: number }
interface MapStatsData {
  id: string; name: string; games: number; redWins: number; blueWins: number; ties: number; redCaps: number; blueCaps: number; avgSecs: number; shutouts: number;
  fastest: { game: number; name: string; user: string | null; secs: number; ended: number }[];
  leaders: { captures: Leader[]; assists: Leader[]; returns: Leader[]; wins: Leader[] };
  recent: { id: number; ended: number; red: number; blue: number; secs: number; mode: string }[];
}
const day = (t: number) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
const BOARDS: [keyof MapStatsData['leaders'], string, (v: number) => string][] = [
  ['captures', 'Caps a game', (v) => v.toFixed(2)],
  ['assists', 'Assists a game', (v) => v.toFixed(2)],
  ['returns', 'Returns a game', (v) => v.toFixed(2)],
  ['wins', 'Win rate', (v) => `${Math.round(v)}%`],
];

export default function MapStats({ id }: { id: string }) {
  const [d, setD] = useState<MapStatsData | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api<MapStatsData>(`/stats/map/${encodeURIComponent(id)}`).then(setD).catch((e) => setErr(e.message));
  }, [id]);
  useEffect(() => {
    if (d) document.title = `${d.name} stats · TagBalls`;
  }, [d]);
  if (err)
    return (
      <div className="page narrow center-page">
        <div className="panel empty" style={{ width: '100%', maxWidth: 460 }}>
          <span className="empty-ico"><IconTrophy size={26} /></span>
          <h3>Map stats</h3>
          <p>{err}</p>
          <Link to="/maps" className="btn sm">Maps</Link>
        </div>
      </div>
    );
  if (!d)
    return (
      <div className="page narrow">
        <div className="skel" style={{ height: 90, marginBottom: 16 }} />
        <div className="skel" style={{ height: 300 }} />
      </div>
    );
  const decided = d.redWins + d.blueWins + d.ties;
  const pct = (n: number) => (decided ? Math.round((100 * n) / decided) : 0);
  return (
    <div className="page narrow">
      <div className="page-head">
        <div>
          <h1>{d.name}</h1>
        </div>
        <Link to={`/map/${encodeURIComponent(d.id)}`} className="btn sm ghost">Map page</Link>
      </div>
      { }
      {d.games === 0 && <p className="muted" data-testid="ms-empty">No saved games on this map yet.</p>}
      {d.games > 0 && (
        <div className="st-tiles" style={{ marginTop: 0 }}>
          <div className="panel stat-tile hl"><span className="v">{d.games.toLocaleString()}</span><span className="k">Games</span></div>
          {!!d.avgSecs && <div className="panel stat-tile"><span className="v">{fmtDuration(d.avgSecs * TICK_RATE)}</span><span className="k">Avg length</span></div>}
          <div className="panel stat-tile"><span className="v o">{d.redCaps}</span><span className="k">Red caps a game</span></div>
          <div className="panel stat-tile"><span className="v d">{d.blueCaps}</span><span className="k">Blue caps a game</span></div>
          <div className="panel stat-tile"><span className="v">{`${Math.round((100 * d.shutouts) / d.games)}%`}</span><span className="k">Shutouts</span></div>
        </div>
      )}
      {decided > 0 && (
        <section className="panel map-split" style={{ marginTop: 16 }}>
          <div className="map-split-head">
            <b className="red">Red {pct(d.redWins)}%</b>
            {d.ties > 0 && <span className="muted small">{pct(d.ties)}% ties</span>}
            <b className="blue">Blue {pct(d.blueWins)}%</b>
          </div>
          <div className="map-split-bar" role="img" aria-label={`Red wins ${pct(d.redWins)}%, blue wins ${pct(d.blueWins)}%`}>
            <i className="r" style={{ width: `${pct(d.redWins)}%` }} />
            <i className="t" style={{ width: `${pct(d.ties)}%` }} />
            <i className="b" style={{ width: `${pct(d.blueWins)}%` }} />
          </div>
          <span className="muted small">Wins by side, {decided} saved {decided === 1 ? 'game' : 'games'}</span>
        </section>
      )}
      {d.fastest.length > 0 && (
      <section className="panel st-panel">
        <h2>Fastest caps</h2>
        {(
          <div className="st-scroll freeze rank1">
            <table className="st-table">
              <thead><tr><th>#</th><th style={{ textAlign: 'left' }}>Player</th><th>Grab to cap</th><th>When</th><th>Game</th></tr></thead>
              <tbody>
                {d.fastest.map((f, i) => (
                  <tr key={`${f.game}:${i}`}>
                    <td>{i + 1}</td>
                    <td style={{ textAlign: 'left' }}>{f.user ? <Link to={`/u/${encodeURIComponent(f.user)}`}>{f.name}</Link> : <span className="st-strong">{f.name}</span>}</td>
                    <td className={i === 0 ? 'st-top' : 'st-strong'}>{f.secs.toFixed(2)}s</td>
                    <td>{day(f.ended)}</td>
                    <td><Link to={`/m/${f.game}`}>View</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}
      {/* only the boards with someone on them */}
      <div className="ms-boards">
        {BOARDS.filter(([k]) => d.leaders[k].length > 0).map(([k, title, fmt]) => (
          <section key={k} className="panel st-panel ms-board">
            <h3>{title}</h3>
            {(
              d.leaders[k].map((l, i) => (
                <div key={l.name} className="ms-row">
                  <span className="rank">{i + 1}</span>
                  <Link to={`/u/${encodeURIComponent(l.name)}`} className="who"><Flair id={l.flair} size={14} />{shownName(l)}</Link>
                  <span className="s">{l.games} games</span>
                  <span className="v">{fmt(l.value)}</span>
                </div>
              ))
            )}
          </section>
        ))}
      </div>
      {d.recent.length > 0 && (
      <section className="panel st-panel">
        <h2>Latest games</h2>
        {(
          d.recent.map((g) => (
            <div key={g.id} className="ms-row">
              <Link to={`/m/${g.id}`} className="who">{day(g.ended)}</Link>
              <span className="s">{MODE_LABEL[g.mode as MapMode] ?? g.mode} · {fmtDuration(g.secs * TICK_RATE)}</span>
              <span className="v"><span style={{ color: 'var(--red-ink)' }}>{g.red}</span>–<span style={{ color: 'var(--blue-ink)' }}>{g.blue}</span></span>
            </div>
          ))
        )}
      </section>
      )}
      {d.games > 0 && <p className="muted small st-note">Best players need 3 games here (5 for win rate). Saved games with at least one account count.</p>}
    </div>
  );
}
