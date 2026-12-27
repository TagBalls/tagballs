/* The profile's pair stats (shared/pairStatsLive.ts; server/pairStats.ts): "You and <name>" on someone else's profile
   (signed in), and Teammates and rivals one click deeper, both in the Stats place. The full view is /compare/<a>/<b>
   (pages/Compare.tsx). Who shows is the server's: hidden players, stats off and blocks never reach the page. */
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Flair, Link } from './bits';
import { PAIR_SCAN, foldPairs, pairPct, type CompareOut, type PairLists, type PairRow } from '../../shared/pairStats';
import './stats.css';
import './profilePairs.css';

const enc = encodeURIComponent;
export const pctText = (r: Parameters<typeof pairPct>[0]) => {
  const p = pairPct(r);
  return p === null ? '–' : `${p}%`;
};
const gamesText = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'game' : 'games'}`;
const tip = (n: number, w: number, l: number) => `${w} won, ${l} lost${n - w - l ? `, ${n - w - l} tied` : ''}`;

/* you and the profile's player: your record together and against */
export function YouAnd({ me, name, shown }: { me: string; name: string; shown: string }) {
  const [d, setD] = useState<CompareOut | null>(null);
  useEffect(() => {
    let alive = true;
    api<CompareOut>(`/compare/${enc(me)}/${enc(name)}`).then((r) => alive && setD(r)).catch(() => alive && setD(null));
    return () => {
      alive = false;
    };
  }, [me, name]);
  if (!d) return null;
  const { together: t, against: a } = foldPairs(d.buckets);
  const any = t.n + a.n > 0;
  return (
    <section className="panel st-panel pair-you" data-testid="pair-you">
      <div className="st-head">
        <h2>You and {shown}</h2>
        {any && <Link to={`/compare/${enc(me)}/${enc(name)}`} className="btn sm ghost" data-testid="pair-you-compare">Compare</Link>}
      </div>
      {!any ? (
        <p className="muted small">No games with {shown} yet.</p>
      ) : (
        <div className="pair-two">
          <div title={tip(t.n, t.w, t.l)}><span className="pair-k">Together</span><b>{t.w}-{t.l}</b><span className="muted small">{gamesText(t.n)}</span></div>
          <div title={tip(a.n, a.w, a.l)}><span className="pair-k">Against</span><b>{a.w}-{a.l}</b><span className="muted small">{gamesText(a.n)}</span></div>
        </div>
      )}
    </section>
  );
}

type Side = 'mates' | 'rivals';

/* Teammates (10+ games together, best win % first) and Rivals (10+ games against, most first): nothing is read until
   one is picked */
export function PairPanel({ name, mine }: { name: string; mine: boolean }) {
  const [side, setSide] = useState<Side | null>(null);
  const [d, setD] = useState<PairLists | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!side || d) return;
    let alive = true;
    api<PairLists>(`/pairs/${enc(name)}`).then((r) => alive && setD(r)).catch((e) => alive && setErr(e.message));
    return () => {
      alive = false;
    };
  }, [side, name]);
  const rows: PairRow[] = !d ? [] : side === 'rivals' ? d.rivals : d.teammates;
  const min = d?.min ?? 10;
  return (
    <section className="panel st-panel" data-testid="pair-panel">
      <div className="st-head">
        <h2>{side === 'mates' ? 'Teammates' : side === 'rivals' ? 'Rivals' : 'Teammates and rivals'}</h2>
        <div className="seg" role="group" aria-label="Show">
          {([['mates', 'Teammates'], ['rivals', 'Rivals']] as [Side, string][]).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={side === k} className={side === k ? 'on' : ''} data-pair={k} onClick={() => setSide((v) => (v === k ? null : k))}>{label}</button>
          ))}
        </div>
      </div>
      {side && (!d ? (
        err ? <p className="muted small">{err}</p> : <div className="skel" style={{ height: 120 }} />
      ) : rows.length === 0 ? (
        <p className="muted small" data-testid="pair-empty">{side === 'mates' ? `No one with ${min} games together yet.` : `No one with ${min} games against yet.`}</p>
      ) : (
        <div className="st-scroll">
          <table className="st-table pair-table" data-testid={`pair-${side}`}>
            <thead><tr><th>Player</th><th>Games</th><th>Won</th><th>Lost</th><th>Win %</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name}>
                  <td><Link to={`/u/${enc(r.name)}`} className="mate-name"><Flair id={r.flair} size={16} /><span>{r.displayName || r.name}</span></Link></td>
                  <td><Link to={`/compare/${enc(name)}/${enc(r.name)}`} title="Compare">{r.games}</Link></td>
                  <td>{r.wins}</td>
                  <td>{r.losses}</td>
                  <td className="st-strong">{pctText(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {side && d && rows.length > 0 && (
        <p className="muted small st-note">
          {side === 'mates' ? `${min} or more games together, best win % first.` : `${min} or more games against, most first. Won and lost are ${mine ? 'yours' : `${name}’s`}.`}
          {` From the last ${PAIR_SCAN.toLocaleString()} games.`}
        </p>
      )}
    </section>
  );
}
