/* /compare/<a>/<b>: two players' record together and against, with All / Casual / Ranked and the mode (shared/
   pairStatsLive.ts; server/pairStats.ts compareFor). One read; the filters fold it on the page. */
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Flair, Link } from '../ui/bits';
import { IconUser } from '../ui/icons';
import { PAIR_SCAN, foldPairs, type CompareOut, type PairKind, type PairMode } from '../../shared/pairStats';
import { FLAG_KIND_NAME } from '../../shared/captureLive';
import { pctText } from '../ui/profilePairs';
import '../ui/stats.css';
import '../ui/profilePairs.css';

const enc = encodeURIComponent;
const KINDS: [PairKind, string][] = [['all', 'All'], ['casual', 'Casual'], ['ranked', 'Ranked']];
const MODES: [PairMode, string][] = [['all', 'All modes'], ['ctf', FLAG_KIND_NAME.ctf], ['nf', FLAG_KIND_NAME.nf]];

export default function Compare({ a, b }: { a: string; b: string }) {
  const [d, setD] = useState<CompareOut | null>(null);
  const [err, setErr] = useState('');
  const [kind, setKind] = useState<PairKind>('all');
  const [mode, setMode] = useState<PairMode>('all');
  useEffect(() => {
    api<CompareOut>(`/compare/${enc(a)}/${enc(b)}`).then(setD).catch((e) => setErr(e.message));
  }, [a, b]);
  const an = d ? d.a.displayName || d.a.name : a, bn = d ? d.b.displayName || d.b.name : b;
  useEffect(() => {
    if (d) document.title = `${an} and ${bn} · TagBalls`;
  }, [d]);
  if (err)
    return (
      <div className="page narrow center-page">
        <div className="panel empty" style={{ width: '100%', maxWidth: 460 }}>
          <span className="empty-ico"><IconUser size={26} /></span>
          <h3>Compare</h3>
          <p>{err}</p>
          <Link to="/players" className="btn sm">Players</Link>
        </div>
      </div>
    );
  if (!d)
    return (
      <div className="page narrow">
        <div className="skel" style={{ height: 90, marginBottom: 16 }} />
        <div className="skel" style={{ height: 240 }} />
      </div>
    );
  const all = foldPairs(d.buckets);
  const { together: t, against: x } = foldPairs(d.buckets, kind, mode);
  const seg = <T extends string>(label: string, list: [T, string][], cur: T, set: (v: T) => void, key: string) => (
    <div className="seg" role="group" aria-label={label}>
      {list.map(([k, text]) => <button key={k} type="button" aria-pressed={cur === k} className={cur === k ? 'on' : ''} data-testid={`compare-${key}-${k}`} onClick={() => set(k)}>{text}</button>)}
    </div>
  );
  const tile = (v: string | number, k: string, hl = false) => <div className={`panel stat-tile${hl ? ' hl' : ''}`}><span className="v">{v}</span><span className="k">{k}</span></div>;
  return (
    <div className="page narrow compare-page" data-testid="compare-page">
      <div className="page-head">
        <div>
          <h1>
            <Link to={`/u/${enc(d.a.name)}`}><Flair id={d.a.flair} size={22} /> {an}</Link> and <Link to={`/u/${enc(d.b.name)}`}><Flair id={d.b.flair} size={22} /> {bn}</Link>
          </h1>
        </div>
      </div>
      {all.together.n + all.against.n === 0 ? (
        <p className="muted" data-testid="compare-empty">No games together yet.</p>
      ) : (
        <>
          <div className="compare-filters">
            {seg('Games', KINDS, kind, setKind, 'kind')}
            {seg('Mode', MODES, mode, setMode, 'mode')}
          </div>
          <section className="panel st-panel" data-testid="compare-together">
            <h2>Together</h2>
            <div className="stat-tiles compare-tiles">
              {tile(t.n.toLocaleString(), 'Games', true)}
              {tile(t.w, 'Won')}
              {tile(t.l, 'Lost')}
              {tile(pctText(t), 'Win %')}
            </div>
          </section>
          <section className="panel st-panel" data-testid="compare-against">
            <h2>Against</h2>
            <div className="stat-tiles compare-tiles">
              {tile(x.n.toLocaleString(), 'Games', true)}
              {tile(x.w, `${an} won`)}
              {tile(x.l, `${bn} won`)}
              {tile(x.n - x.w - x.l, 'Ties')}
            </div>
          </section>
        </>
      )}
      <p className="muted small st-note">Public and ranked capture the flag and neutral flag games with stats on, from each player’s last {PAIR_SCAN.toLocaleString()} games.</p>
    </div>
  );
}
