import { useState } from 'react';
import { setSettings, useSettings } from '../lib/settings';
import { useMe } from '../lib/me';
import { Link } from './bits';
import { DEFAULT_TARGET, ROLLING_K, WIN_TARGETS, isWinTarget, resultsOf, winsToAll, winsToText, winsToWindow } from '../../shared/winTarget';
import './statsQuick.css';

type Place = 'play' | 'profile';

/* (one plain line: when it applies) */
const NOTE: [on: string, off: string] = ['Applies to games you join from now.', 'Stats off for games you join from now.'];

/* the switch */
export function StatsSwitch({ place = 'play' }: { place?: Place }) {
  const me = useMe();
  const s = useSettings();
  if (!me) {
    return (
      <div className={`sq sq-${place}`} data-testid="stats-switch" data-state="guest">
        <span className="sq-k">Stats</span>
        <Link to="/account" className="sq-sign">Sign in to keep stats</Link>
      </div>
    );
  }
  const on = s.saveStats !== false;
  const note = NOTE[on ? 0 : 1];
  return (
    <div className={`sq sq-${place}`} data-testid="stats-switch" data-state={on ? 'on' : 'off'}>
      <span className="sq-k" id={`sq-k-${place}`}>Stats</span>
      <div className="seg sq-seg" role="group" aria-labelledby={`sq-k-${place}`}>
        <button type="button" className={on ? 'on' : undefined} aria-pressed={on} data-testid="stats-on" onClick={() => setSettings({ saveStats: true })}>On</button>
        <button type="button" className={on ? undefined : 'on off'} aria-pressed={!on} data-testid="stats-off" onClick={() => setSettings({ saveStats: false })}>Off</button>
      </div>
      <span className={`sq-note${on ? '' : ' off'}`} data-testid="stats-note">{note}</span>
    </div>
  );
}

type EndStats = { now: number; best: number; ended?: number; off?: true; to?: { p: number; n: number | null } };

const streakText = (s: EndStats) => (s.ended ? `Streak ended at ${s.ended}` : s.now >= 2 ? `${s.now} wins in a row` : '');

function targetText(to: { p: number; n: number | null }): string {
  if (to.n === null) return `${to.p}% not reachable in your last ${ROLLING_K}`;
  if (to.n === 0) return `At ${to.p}% over your last ${ROLLING_K}`;
  return `${winsToText(to.n, true)} to ${to.p}% (last ${ROLLING_K})`;
}

/* the end screen's line: whether this game counted, the streak, wins to your target */
export function StatsEndLine({ s }: { s?: EndStats }) {
  if (!s) return null;
  const parts = [s.off ? '' : streakText(s), !s.off && s.to ? targetText(s.to) : ''].filter(Boolean);
  if (!s.off && !parts.length) return null;
  return (
    <span className="sq-line" data-testid="end-stats-line">
      {s.off ? <span className="sq-line-off">Not counted: stats off.</span> : parts.map((p, i) => <span key={i} className={i ? 'sq-line-to' : undefined}>{p}</span>)}
    </span>
  );
}

type Bag = Record<string, number> | undefined;
const num = (b: Bag, k: string) => Number(b?.[k] ?? 0) || 0;

/* your own profile: streak, best, wins to your target; the target picker one click deeper */
export function WinTargetCard({ streak, all, last }: { streak?: { now: number; best: number }; all: Bag; last?: string }) {
  const s = useSettings();
  const [pick, setPick] = useState(false);
  const target = isWinTarget(s.winTarget) ? s.winTarget : DEFAULT_TARGET;
  const recent = resultsOf(last);
  const games = num(all, 'games');
  const none = games === 0 && recent.length === 0;
  const ties = all && 'ties' in all ? num(all, 'ties') : Math.max(0, games - num(all, 'wins') - num(all, 'losses'));
  const nAll = winsToAll(games, num(all, 'wins'), ties, target);
  const nWin = winsToWindow(recent, target);
  const cell = (k: string, v: string, sub: string, test: string) => (
    <div className="sq-cell" data-testid={test}>
      <span className="k">{k}</span>
      <span className="v">{v}</span>
      <span className="s">{sub}</span>
    </div>
  );
  const big = (n: number | null) => (n === null ? '–' : n.toLocaleString('en-US'));
  const sub = (n: number | null, rolling: boolean) => (n === null ? (rolling ? 'not reachable in this window' : 'not reachable') : n === 0 ? 'there now' : `more ${n === 1 ? 'win' : 'wins in a row'}`);
  return (
    <section className="panel sq-card" data-testid="win-target">
      <div className="sq-cells">
        {cell('Win streak', String(streak?.now ?? 0), (streak?.now ?? 0) === 1 ? 'win in a row' : 'wins in a row', 'wt-streak')}
        {cell('Best streak', String(streak?.best ?? 0), (streak?.best ?? 0) === 1 ? 'win in a row' : 'wins in a row', 'wt-best')}
        {none ? (
          <div className="sq-cell sq-none" data-testid="wt-none"><span className="k">To {target}%</span><span className="s">No games yet.</span></div>
        ) : (
          <>
            {cell(`To ${target}%, last ${ROLLING_K}`, big(nWin), sub(nWin, true), 'wt-window')}
            {cell(`To ${target}%, all time`, big(nAll), sub(nAll, false), 'wt-all')}
          </>
        )}
      </div>
      <div className="sq-foot">
        <button type="button" className="btn sm ghost" aria-expanded={pick} data-testid="wt-change" onClick={() => setPick((v) => !v)}>Target {target}%</button>
        <StatsSwitch place="profile" />
      </div>
      {pick && (
        <div className="sq-pick" role="group" aria-label="Target win rate" data-testid="wt-pick">
          {WIN_TARGETS.map((t) => (
            <button key={t} type="button" className={`chip${t === target ? ' on' : ''}`} aria-pressed={t === target} onClick={() => { setSettings({ winTarget: t }); setPick(false); }}>{t}%</button>
          ))}
          <span className="muted small">Ties count half. Once picked, your end screen shows it too.</span>
        </div>
      )}
      <p className="muted small sq-card-note">Only you see this.</p>
    </section>
  );
}
