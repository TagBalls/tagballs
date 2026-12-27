
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { fmtDuration, Link } from './bits';
import { MODE_LABEL, type MapMode } from '../../shared/map';
import './stats.css';
import { Pager, usePaged } from './pager';
import { PER } from '../../shared/paging';
import { ProfileStats, bestTip, type StatWindows } from './ProfileStats';
import { MODE_COLS, modeRows, periodCols } from './profileStatRows';
import { StatsTable } from './statsTable';
import { Strip, hm, periodLabel } from './profileRange';
import { t as tAccount } from '../../i18n/t/account';
import type { ProfileDaysOut } from '../../shared/profileDays';

type Sums = Record<string, number | null>;
interface Recent { id?: number; ended?: number; map_id: string; map_name: string; mode: string; red: number; blue: number; team: number; result: number; score: number; captures: number; assists: number | null; tags: number; returns: number; off: number | null; def: number | null; sup: number | null; play: number }
interface Data { career: Sums; modes: (Sums & { mode: string })[]; maps: (Sums & { map_id: string; map_name: string })[]; seasons: (Sums & { season: number })[]; season: number; recent: Recent[] }

const n = (s: Sums, k: string) => Number(s[k] ?? 0);
/* a breakdown row's number a game (time as m:ss) */
const each = (s: Sums, k: string, ticks: boolean) => {
  const g = n(s, 'games');
  if (!g) return '–';
  return ticks ? fmtDuration(n(s, k) / g) : (n(s, k) / g).toFixed(2);
};
function EggStats({ s }: { s: Sums }) {
  const g = n(s, 'egames');
  const each = (k: string) => (g ? (n(s, k) / g).toFixed(1) : '-');
  const usage = n(s, 'team_hold') > 0 ? `${Math.round((100 * n(s, 'ehold')) / n(s, 'team_hold'))}%` : '-';
  const rows: [string, string, string, string][] = [
    ['Assists', 'eassists', 'You passed to a teammate who scored soon after the catch', ''],
    ['Takeaways', 'takeaways', 'You took the egg from the other side', ''],
    ['Turnovers', 'turnovers', 'You lost the egg to the other side', ''],
  ];
  return (
    <section className="panel st-panel" data-testid="egg-stats">
      <h2 style={{ marginBottom: 10 }}>Eggball </h2>
      <div className="st-scroll freeze">
        <table className="st-table">
          <thead><tr><th /><th>Total</th><th>A game</th></tr></thead>
          <tbody>
            {rows.map(([label, k, tip]) => (
              <tr key={k}><td title={tip} className="st-strong">{label}</td><td>{n(s, k).toLocaleString()}</td><td>{each(k)}</td></tr>
            ))}
            <tr><td title="Your share of your side's time with the egg" className="st-strong">Usage</td><td>{usage}</td><td>{usage}</td></tr>
          </tbody>
        </table>
      </div>
      <p className="muted small st-note">{g.toLocaleString()} Eggball {g === 1 ? 'game' : 'games'} counted, from November 23, 2026.</p>
    </section>
  );
}
const winPct = (s: Sums) => (n(s, 'games') ? `${Math.round(((n(s, 'wins') + n(s, 'ties') * 0.5) / n(s, 'games')) * 100)}%` : '–');
const rating = (v: number | null | undefined) => (v === null || v === undefined ? '–' : String(Math.round(v)));

type Split = 'season' | 'map';

export function ProfileStatsTab({ name, totals, days, windows, streak }: { name: string; totals: Record<string, number>; days?: ProfileDaysOut; windows?: StatWindows; streak?: ReactNode }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  /* the season or map breakdown: none until asked for */
  const [split, setSplit] = useState<Split | null>(null);
  useEffect(() => {
    api<Data>(`/stats/player/${encodeURIComponent(name)}`).then(setD).catch((e) => setErr(e.message));
  }, [name]);
  /* the player's calendar periods, only for a viewer who may see them (server/profileDays.ts) */
  const open = days && !('hidden' in days) ? days : null;
  const cols = periodCols({
    totals,
    saved: open?.saved as unknown as { today: Sums; week: Sums; month: Sums; season: Sums | null } | undefined,
    play: open?.play,
    windows,
    career: d?.career ?? null,
    labels: { today: periodLabel('today'), week: periodLabel('week'), month: periodLabel('month'), season: periodLabel('season'), all: periodLabel('all') },
    bestTip: bestTip(windows?.best),
  });
  const rows = !d || !split ? [] : split === 'season' ? d.seasons.map((r) => ({ key: String(r.season), label: r.season ? `Season ${r.season}` : 'Before seasons', s: r as Sums, link: '' }))
    : d.maps.map((r) => ({ key: r.map_id, label: r.map_name, s: r as Sums, link: `/stats/map/${encodeURIComponent(r.map_id)}` }));
  /* a page of the breakdown (?spage=; the maps one has up to 30) */
  const top = useRef<HTMLDivElement>(null);
  const paged = usePaged(rows, PER.rows, { param: 'spage', reset: `${name}|${split}`, anchor: top });
  const modes = d ? modeRows(d.modes, (m) => MODE_LABEL[m as MapMode] ?? m) : [];
  const c = d?.career;
  const played = !!c && n(c, 'games') > 0;
  const splits = [...(d?.seasons.length ? [['season', 'By season']] : []), ['map', 'By map']] as [Split, string][];
  return (
    <>
      <ProfileStats
        cols={cols}
        hm={hm}
        head={<h2>Stats</h2>}
        note={
          <>
            <p className="muted small">Saved games with at least one account. Assists, handoffs, blocks, button support and kept flags count from November 11, 2026.</p>
            {err && <p className="muted small">{err}</p>}
            {days && !open && <p className="muted small profile-range-note" data-testid="profile-days-private">{tAccount('account.profileDays.private')}</p>}
          </>
        }
      />
      {open && <Strip strip={open.strip} since={open.since} utc={!!open.utc} />}
      {streak}
      {!d ? (!err && <div className="skel" style={{ height: 220, marginTop: 16 }} />) : !played ? (
        <div className="panel st-panel st-empty"><p className="muted">No saved games yet.</p></div>
      ) : (
        <>
          {modes.length > 0 && <section className="panel st-panel" data-testid="profile-modes-panel">
            <h2 style={{ marginBottom: 10 }}>By mode</h2>
            <StatsTable players={modes} val={(id, at) => modes[id - 1]?.cells[at] ?? 0} cols={MODE_COLS} you={-1} who="Mode" name={(m) => <span className="st-strong">{m.name}</span>} testId="profile-modes" />
            <p className="muted small st-note">Counts and times are a game. Score, O, D and S are averages.</p>
          </section>}
          {n(c!, 'egames') > 0 && <EggStats s={c!} />}
          <section className="panel st-panel" ref={top} data-testid="profile-split">
            <div className="st-head">
              <h2>{split === 'season' ? 'By season' : split === 'map' ? 'By map' : 'Seasons and maps'}</h2>
              <div className="seg" role="group" aria-label="Break down by">
                {splits.map(([k, label]) => <button key={k} type="button" aria-pressed={split === k} className={split === k ? 'on' : ''} data-split={k} onClick={() => setSplit((v) => (v === k ? null : k))}>{label}</button>)}
              </div>
            </div>
            {split && (rows.length === 0 ? <p className="muted small">Nothing yet.</p> : (
              <div className="st-scroll freeze">
                <table className="st-table">
                  <thead>
                    <tr><th>{split === 'map' ? 'Map' : 'Season'}</th><th>Games</th><th>Win %</th><th>Caps</th><th>Assists</th><th>Returns</th><th>Hold</th><th className="st-o">O</th><th className="st-d">D</th><th className="st-s">S</th></tr>
                  </thead>
                  <tbody>
                    {paged.shown.map((r) => (
                      <tr key={r.key}>
                        <td>{r.link ? <Link to={r.link}>{r.label}</Link> : <span className="st-strong">{r.label}</span>}</td>
                        <td>{n(r.s, 'games')}</td>
                        <td>{winPct(r.s)}</td>
                        <td title="A game">{each(r.s, 'captures', false)}</td>
                        <td title="A game">{each(r.s, 'assists', false)}</td>
                        <td title="A game">{each(r.s, 'returns', false)}</td>
                        <td title="A game">{each(r.s, 'hold', true)}</td>
                        <td>{rating(r.s.off)}</td>
                        <td>{rating(r.s.def)}</td>
                        <td>{rating(r.s.sup)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
            {split && <Pager info={paged.info} onPage={paged.setPage} label={`${split} pages`} className="tight" testId="split-pager" />}
            {split && <p className="muted small st-note">Caps, assists, returns and hold are a game.{split === 'map' ? ' The 30 maps played most.' : ''}</p>}
          </section>
          <section className="panel st-panel">
            <h2 style={{ marginBottom: 10 }}>Recent matches</h2>
            <div className="st-scroll freeze">
              <table className="st-table">
                <thead><tr><th>Map</th><th>Result</th><th>Score</th><th>Caps</th><th>Assists</th><th>Tags</th><th>Returns</th><th className="st-o">O</th><th className="st-d">D</th><th className="st-s">S</th></tr></thead>
                <tbody>
                  {d.recent.map((g, i) => (
                    <tr key={g.id ?? `n${i}`}>
                      <td>{g.id ? <Link to={`/m/${g.id}`}>{g.map_name}</Link> : g.map_name} <span className="muted small">{MODE_LABEL[g.mode as MapMode] ?? g.mode}</span></td>
                      <td><span className={g.result > 0 ? 'win' : g.result < 0 ? 'loss' : ''}>{g.result > 0 ? 'Win' : g.result < 0 ? 'Loss' : 'Tie'}</span></td>
                      <td><span style={{ color: 'var(--red-ink)' }}>{g.red}</span>–<span style={{ color: 'var(--blue-ink)' }}>{g.blue}</span></td>
                      <td>{g.captures}</td>
                      <td>{g.assists ?? '–'}</td>
                      <td>{g.tags}</td>
                      <td>{g.returns}</td>
                      <td>{rating(g.off)}</td>
                      <td>{rating(g.def)}</td>
                      <td>{rating(g.sup)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}
