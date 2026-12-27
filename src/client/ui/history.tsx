/* The profile's game history (filters, numbered pages from the server: ?hpage=, real or bot games among them) and who
   you play with (best teammates, toughest opponents). Server: src/server/history.ts. */
import { Fragment, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { Pager, usePage } from './pager';
import { pageOf, type PageInfo } from '../../shared/paging';
import { Flair, Link } from './bits';
import { IconBot, IconPlay } from './icons';
import './history.css';

type GameType = 'real' | 'bots' | 'all';
interface Counts { real: number; bots: number; unknown: number }
/* l: left a ranked game and wasn't back in time; f: took the seat of this name (a stand-in bot or a replacement) */
interface Person { n: string; u?: string; b?: 1; l?: 1; f?: string }
interface HistGame {
  /* id, ended, secs: left out for a viewer the player keeps their activity from (server/profileDays.ts) */
  id?: number; ended?: number; map: string; mapId: string; mode: string; red: number; blue: number; team: number; result: number;
  secs?: number; private: boolean; humans: number | null; bots: number | null; type: 'real' | 'bots' | null;
  caps: number; tags: number; returns: number; score: number; mates: Person[]; foes: Person[];
  /* ranked: your rating change and what scaled it; you left; you played in someone's seat */
  delta?: number; note?: string; left?: boolean; for?: string;
}
interface Mate { name: string; displayName: string | null; flair: string | null; games: number; wins: number; losses: number }

const MODE: Record<string, string> = { ctf: 'Capture the flag', nf: 'Neutral flag', rally: 'Rally' };
const enc = encodeURIComponent;
/* ties count as half, like the stats table */
const pct = (w: number, l: number, n: number) => (n ? `${Math.round(((w + (n - w - l) / 2) / n) * 100)}%` : '–');
const len = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const when = (t: number) =>
  new Date(t).toLocaleString([], { month: 'short', day: 'numeric', ...(new Date(t).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}), hour: 'numeric', minute: '2-digit' });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* Best teammates and toughest opponents: accounts you've played 5 or more games with. */
export function PlayedWith({ name, mine }: { name: string; mine: boolean }) {
  const [data, setData] = useState<{ teammates: Mate[]; opponents: Mate[]; min: number } | null>(null);
  useEffect(() => {
    let alive = true;
    api<{ teammates: Mate[]; opponents: Mate[]; min: number }>(`/history/${enc(name)}/mates`).then((r) => alive && setData(r)).catch(() => alive && setData(null));
    return () => {
      alive = false;
    };
  }, [name]);
  if (!data) return null;
  const list = (title: string, rows: Mate[], rate: string, empty: string) => (
    <div className="panel mates-panel">
      <div className="mate-row head"><h3>{title}</h3><span className="num">Games</span><span className="num">{rate}</span></div>
      {rows.length === 0 ? (
        <p className="muted small mates-empty">{empty}</p>
      ) : (
        rows.map((m) => (
          <div key={m.name} className="mate-row">
            <Link to={`/u/${enc(m.name)}`} className="mate-name"><Flair id={m.flair} size={16} /><span>{m.displayName || m.name}</span></Link>
            <span className="num">{m.games}</span>
            <span className="num rate" title={`${m.wins} won, ${m.losses} lost`}>{pct(m.wins, m.losses, m.games)}</span>
          </div>
        ))
      )}
    </div>
  );
  const who = mine ? 'you' : name;
  return (
    <>
      <div className="section-head"><div><span className="eyebrow">Accounts, {data.min} or more games</span><h2>Played with</h2></div></div>
      <div className="mates-grid">
        {list('Best teammates', data.teammates, 'Win %', `Nobody yet. Play ${data.min} games on a team with someone.`)}
        {list('Toughest opponents', data.opponents, 'Win %', `Nobody has beaten ${who} enough yet.`)}
      </div>
    </>
  );
}

const Names = ({ list }: { list: Person[] }) => (
  <>
    {list.map((p, i) => (
      <Fragment key={i}>
        {i > 0 && ', '}
        {p.b ? (
          <span className="hist-bot" title="Bot"><IconBot size={12} />{p.n}</span>
        ) : p.u ? (
          <Link to={`/u/${enc(p.u)}`}>{p.n}</Link>
        ) : (
          <span>{p.n}</span>
        )}
        {p.l ? <span className="hist-role">left</span> : p.f ? <span className="hist-role">for {p.f}</span> : null}
      </Fragment>
    ))}
  </>
);

function Row({ g }: { g: HistGame }) {
  const res = g.result > 0 ? ['w', 'Win'] : g.result < 0 ? ['l', 'Loss'] : ['t', 'Tie'];
  const mineSide = g.team === 1 ? 'red' : 'blue', theirSide = g.team === 1 ? 'blue' : 'red';
  return (
    <div className="hist-row">
      <span className={`res ${res[0]}`}>{res[1]}</span>
      <div className="hist-main">
        <div className="hist-title">
          <b>{g.id ? <Link to={`/m/${g.id}`} className="hist-match" title="Match stats">{g.map}</Link> : g.map}</b>
          <span className="muted">{MODE[g.mode] ?? g.mode}</span>
          {g.private && <span className="pill gray">Custom</span>}
          {g.type === 'bots' && <span className="pill gray">Bot game</span>}
          {g.delta !== undefined && (
            <span className={`hist-rate ${g.delta > 0 ? 'up' : g.delta < 0 ? 'down' : ''}`} title="Rating change">
              {g.delta > 0 ? `+${g.delta}` : g.delta < 0 ? `−${-g.delta}` : '±0'}{g.note ? `, ${g.note}` : ''}
            </span>
          )}
          {g.left && <span className="pill gray">You left</span>}
          {g.for && <span className="pill gray">In {g.for}’s seat</span>}
        </div>
        <div className="hist-meta">
          {g.ended !== undefined && g.secs !== undefined && `${when(g.ended)} · ${len(g.secs)}`}
          {g.humans !== null && `${g.ended !== undefined ? ' · ' : ''}${plural(g.humans, 'person', 'people')}${g.bots ? `, ${plural(g.bots, 'bot')}` : ''}`}
        </div>
        {g.humans === null ? (
          <div className="hist-people muted">Players weren’t saved for older games.</div>
        ) : (
          <div className="hist-people">
            <span className="hist-side"><span className={`hist-k ${mineSide}`}><i />With</span>{g.mates.length ? <Names list={g.mates} /> : <span className="muted">Nobody</span>}</span>
            <span className="hist-side"><span className={`hist-k ${theirSide}`}><i />Against</span>{g.foes.length ? <Names list={g.foes} /> : <span className="muted">Nobody</span>}</span>
          </div>
        )}
      </div>
      <div className="hist-score" aria-label={`Score ${g.red} to ${g.blue}`}><span className="red">{g.red}</span><span className="muted">–</span><span className="blue">{g.blue}</span></div>
      <div className="hist-mine">
        <span><b>{g.caps}</b>Caps</span>
        <span><b>{g.tags}</b>Tags</span>
        <span><b>{g.returns}</b>Returns</span>
      </div>
    </div>
  );
}

type Filters = { result: string; mode: string; map: string; type: GameType; vis: string };
const NO_FILTERS: Filters = { result: 'all', mode: '', map: '', type: 'all', vis: '' };

/* This player's games, newest first, a page at a time (?hpage=, HISTORY_PER on the server). Give it key={name} so
   another profile starts fresh. */
export function GameHistory({ name, mine }: { name: string; mine: boolean }) {
  const [f, setF] = useState<Filters>(NO_FILTERS);
  const top = useRef<HTMLDivElement>(null);
  const [page, setPage] = usePage({ param: 'hpage', reset: JSON.stringify(f), anchor: top });
  const [games, setGames] = useState<HistGame[] | null>(null);
  const [info, setInfo] = useState<PageInfo | null>(null);
  const [maps, setMaps] = useState<{ id: string; name: string; n: number }[] | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const query = () => {
    const q = new URLSearchParams();
    if (f.result !== 'all') q.set('result', f.result);
    if (f.mode) q.set('mode', f.mode);
    if (f.map) q.set('map', f.map);
    if (f.type !== 'all') q.set('type', f.type);
    if (f.vis) q.set('vis', f.vis);
    q.set('page', String(page));
    if (!maps) q.set('maps', '1');
    return `/history/${enc(name)}?${q}`;
  };
  type Page = { games: HistGame[]; next: number | null; total: number; page: number; per: number; maps?: { id: string; name: string; n: number }[]; counts?: Counts };
  useEffect(() => {
    let alive = true;
    setBusy(true);
    setErr('');
    api<Page>(query())
      .then((r) => {
        if (!alive) return;
        setGames(r.games);
        setInfo(pageOf(r.total ?? r.games.length, r.page ?? 1, r.per ?? (r.games.length || 1)));
        if (r.maps) setMaps(r.maps);
        if (r.counts) setCounts(r.counts);
      })
      .catch((e) => alive && setErr(e.message))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [name, f, page]);
  const set = (p: Partial<Filters>) => setF((x) => ({ ...x, ...p }));
  const filtered = JSON.stringify(f) !== JSON.stringify(NO_FILTERS);
  const total = counts ? counts.real + counts.bots + counts.unknown : 0;

  if (games && !games.length && !filtered && !busy)
    return (
      <>
        <div className="section-head"><div><span className="eyebrow">History</span><h2>Games</h2></div></div>
        <div className="panel empty">
          <span className="empty-ico"><IconPlay size={24} /></span>
          <h3>No games yet</h3>
          <p>Finished games show up here.</p>
          {mine && <Link to="/play" className="btn primary sm"><IconPlay size={14} />Play now</Link>}
        </div>
      </>
    );
  return (
    <>
      <div className="section-head">
        <div><span className="eyebrow">History</span><h2>Games</h2></div>
        {total > 0 && <span className="muted small">{plural(total, 'saved game')}</span>}
      </div>
      <div className="hist-filters">
        <div className="seg" role="group" aria-label="Result">
          {([['all', 'All'], ['win', 'Wins'], ['loss', 'Losses']] as const).map(([k, label]) => (
            <button key={k} className={f.result === k ? 'on' : ''} onClick={() => set({ result: k })}>{label}</button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Which games">
          {([['all', 'All games'], ['real', 'Real games'], ['bots', 'Bot games']] as const).map(([k, label]) => (
            <button key={k} className={f.type === k ? 'on' : ''} onClick={() => set({ type: k })}>{label}</button>
          ))}
        </div>
        <select aria-label="Mode" value={f.mode} onChange={(e) => set({ mode: e.target.value })}>
          <option value="">Any mode</option>
          {Object.entries(MODE).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <select aria-label="Map" value={f.map} onChange={(e) => set({ map: e.target.value })}>
          <option value="">Any map</option>
          {maps?.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.n})</option>)}
        </select>
        <select aria-label="Public or custom" value={f.vis} onChange={(e) => set({ vis: e.target.value })}>
          <option value="">Public and custom</option>
          <option value="public">Public</option>
          <option value="private">Custom</option>
        </select>
      </div>
      {f.type !== 'all' && !!counts?.unknown && <p className="muted small hist-note">Older games aren’t sorted into real or bot games, so they only show in All games.</p>}
      {err && <p className="muted small hist-note">{err}</p>}
      {!games ? (
        <div className="panel hist-list">{Array.from({ length: 4 }, (_, i) => <div key={i} className="hist-row"><div className="skel" style={{ height: 54, gridColumn: '1 / -1' }} /></div>)}</div>
      ) : games.length === 0 ? (
        <div className="panel empty">
          <h3>No games match</h3>
          <button className="btn sm" onClick={() => setF(NO_FILTERS)}>Clear filters</button>
        </div>
      ) : (
        <>
          <div className="panel hist-list" ref={top} style={busy ? { opacity: 0.6 } : undefined}>{games.map((g, i) => <Row key={g.id ?? `n${i}`} g={g} />)}</div>
          {info && <Pager info={info} onPage={setPage} label="Game pages" testId="history-pager" />}
        </>
      )}
    </>
  );
}
