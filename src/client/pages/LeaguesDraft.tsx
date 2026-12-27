/* /leagues/<slug>/draft?tier=: a tier's live draft (LEAGUES-L2, a season with tiers; server/playerLeague/draft.ts).
   Content first: the title, one meta line (the pick on the clock and its timer), then the board (each team's picks in
   draft order) and the pool (search, sort; Pick for the captain on the clock). Everyone can watch.
   Polling: GET .../draft?tier=&v=<version>&t=<this page's token> every `every` ms from the server (2 s; 10 s past
   PLD.watchCap viewers, 15 s while the tab is hidden); an unchanged draft answers { same: true } in a few bytes. The
   pool comes once (?pool=1) and picked or released players drop out of it here. It never comes whole again for
   everyone at once: a pick taken back that this page's pool lacks is asked for alone (?ids=, after up to 1 s); when
   the draft ends the free agents are worked out here from the pool (the tier each player falls to), and only
   captains and staff, who add them, ask for the list (after up to 3 s); a draft opened again after its end asks for
   the pool (after up to 3 s) only on a page that came in after the end.
   League managers pause, resume and take back the last pick here (each in the staff log). English only for now. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, shownName } from '../lib/api';
import { Link } from '../ui/bits';

import { page as pageTitle } from '../../shared/seoCore';
import { PL_DAYS, type PlDraftView, type PlPoolRow } from '../../shared/playerLeague';
import { PL_TIER_KEYS, homeTier, tierWord } from '../../shared/playerLeagueDraft';
import { LeagueTitle } from './Leagues';
import './leagues.css';
import './leagues-draft.css';

type Sort = 'rating' | 'games' | 'win' | 'caps' | 'returns';
const SORTS: [Sort, string][] = [['rating', 'Rating'], ['games', 'Games'], ['win', 'Win %'], ['caps', 'Caps'], ['returns', 'Returns']];
type Pool = { rows: PlPoolRow[]; kind: 'pool' | 'free' };
/* a follow-up ask: its query and the most it waits (spread, so every viewer doesn't ask in the same instant) */
type Follow = { q: string; spread: number };
const onBoard = (d: PlDraftView) => new Set(d.teams.flatMap((t) => t.picks.map((p) => p.player.id)).filter((id) => id > 0));
const clockText = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export default function LeaguesDraft({ slug }: { slug: string }) {
  const tierKey = new URLSearchParams(location.search).get('tier') ?? '';
  const tier = Math.max(0, (PL_TIER_KEYS as readonly string[]).indexOf(tierKey));
  const base = `/leagues/${slug}/draft?tier=${PL_TIER_KEYS[tier]}`;
  const [v, setV] = useState<PlDraftView | null>(null);
  const [pool, setPool] = useState<Pool | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('rating');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  /* the server's clock minus ours (the timer counts on the server's) */
  const skew = useRef(0);
  const cur = useRef<PlDraftView | null>(null);
  const rowsRef = useRef<Pool | null>(null);
  /* this page's own poll token (signed out: its own poll limit, not its address's) */
  const tok = useRef((Math.random().toString(36).slice(2) + '0000000000').slice(0, 10));

  const keep = (rows: PlPoolRow[], kind: Pool['kind'], part: boolean) => {
    const had = rowsRef.current;
    const next: Pool = part && had ? { rows: [...new Map([...had.rows, ...rows].map((p) => [p.id, p])).values()], kind: had.kind } : { rows, kind };
    rowsRef.current = next;
    setPool(next);
  };
  /* takes an answer; returns what to ask next when the pool changed in a way the board can't tell */
  const take = (d: PlDraftView): Follow | null => {
    skew.current = d.now - Date.now();
    const was = cur.current;
    cur.current = d;
    setV(d);
    if (d.pool) keep(d.pool, 'pool', !!d.part);
    else if (d.free) keep(d.free, 'free', !!d.part);
    if (!was || d.pool || d.free) return null;
    const lead = !!d.you.team || d.you.staff;
    if (was.status === 'done' && d.status !== 'done' && rowsRef.current?.kind === 'free') return { q: '&pool=1', spread: 3000 };
    if (d.status === 'done' && was.status !== 'done' && lead) return { q: '&pool=1', spread: 3000 };
    const after = onBoard(d), have = new Set(rowsRef.current?.rows.map((p) => p.id) ?? []);
    const back = [...onBoard(was)].filter((id) => !after.has(id) && !have.has(id) && !(d.gone ?? []).includes(id));
    return back.length ? { q: `&pool=1&ids=${back.slice(0, 20).join(',')}`, spread: 1000 } : null;
  };

  useEffect(() => {
    let on = true, t: ReturnType<typeof setTimeout> | undefined;
    const load = async (extra: string) => {
      let wait = cur.current?.every ?? 2000;
      try {
        const d = await api<PlDraftView | { same: true; now: number; every: number }>(`${base}${extra || (cur.current ? `&v=${cur.current.v}` : '')}&t=${tok.current}`, { fresh: true });
        if (!on) return;
        setErr('');
        if ('same' in d) {
          skew.current = d.now - Date.now();
          wait = d.every;
        } else {
          wait = d.every;
          const f = take(d);
          if (f) {
            t = setTimeout(() => void load(f.q), Math.random() * f.spread);
            return;
          }
        }
      } catch (e) {
        if (!on) return;
        setErr((e as Error).message || 'Could not load.');
        wait = 10_000;
      }
      const st = cur.current?.status;
      if (st === 'done' || st === 'none') wait = Math.max(wait, 30_000);
      if (document.hidden) wait = Math.max(wait, 15_000);
      t = setTimeout(() => void load(''), wait);
    };
    void load('&pool=1');
    return () => {
      on = false;
      if (t) clearTimeout(t);
    };
  }, [base]);

  useEffect(() => {
    if (v?.status !== 'live') return;
    const i = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(i);
  }, [v?.status]);

  useEffect(() => {
    if (v) document.title = pageTitle(`${v.season.tiers?.[tier]?.short ?? v.league.name} draft`);
  }, [v?.league.name, tier]);

  const picked = useMemo(() => new Set([...(v?.teams.flatMap((t) => t.picks.map((p) => p.player.id)) ?? []), ...(v?.gone ?? [])]), [v]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    /* (the draft over, the pool still the live one: the free agents are those whose lowest tier is this one) */
    const derive = v?.status === 'done' && pool?.kind === 'pool';
    const tiers = v?.season.tiers?.length ?? 1;
    const list = (pool?.rows ?? []).filter((p) => !picked.has(p.id) && (!derive || homeTier(p, tiers) === tier) && (!s || p.name.toLowerCase().includes(s) || (p.displayName ?? '').toLowerCase().includes(s)));
    return list.sort((a, b) => b[sort] - a[sort] || b.rating - a.rating || a.id - b.id);
  }, [pool, picked, q, sort, v?.status, v?.season.tiers?.length, tier]);

  if (err && !v) return <div className="pl-page"><p className="form-err">{err}</p><Link to={`/leagues/${slug}`}>Back to the league</Link></div>;
  if (!v) return <div className="page-loading" aria-busy="true" />;

  const left = v.status === 'live' ? v.deadline - (now + skew.current) : v.left;
  const onClock = v.clock ? v.teams.find((t) => t.id === v.clock!.team) : null;
  const mine = !!v.you.team && v.clock?.team === v.you.team && v.status === 'live';
  const myTeam = v.teams.find((t) => t.id === v.you.team);
  const over = v.status === 'done';
  const tiered = (v.season.tiers?.length ?? 0) > 1 && !v.season.tiers?.[tier]?.short;
  const meta = v.status === 'none'
    ? 'The draft hasn’t opened.'
    : over
      ? `Over · ${v.picks} picks · Order seed ${v.seed}`
      : `Pick ${v.picks + 1} of ${v.total} · ${onClock?.name ?? '?'}${v.status === 'paused' ? ' · Paused' : ''}`;

  const act = async (path: string, body: Record<string, unknown>, done?: string) => {
    setBusy(true);
    setMsg('');
    try {
      const d = await api<PlDraftView>(path, { method: 'POST', body: { tier: PL_TIER_KEYS[tier], ...body } });
      if (d && 'teams' in d && d.v !== undefined) take(d);
      if (done) setMsg(done);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const staffAct = async (what: 'pause' | 'resume' | 'undo') => {
    setBusy(true);
    try {
      await api(`/admin/leagues/${slug}/draft/${what}`, { method: 'POST', body: { tier: PL_TIER_KEYS[tier] } });
      const d = await api<PlDraftView>(`${base}&pool=1&t=${tok.current}`, { fresh: true });
      take(d);
      setMsg('');
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pl-page pl-draft" data-testid="pl-draft">
      <header className="pl-head">
        <div className="pl-title">
          <LeagueTitle l={v.league} season={v.season} tier={tier} />
          <p className="pl-meta" data-testid="pl-draft-meta">
            <Link to={`/leagues/${slug}${tier ? `?tier=${PL_TIER_KEYS[tier]}` : ''}`}>{tiered ? tierWord(tier) : 'Standings'}</Link>
            <span>Draft · {meta}</span>
            {(v.status === 'live' || v.status === 'paused') && <b className={`pl-clock${left < 10_000 ? ' low' : ''}`} data-testid="pl-clock">{clockText(left)}</b>}
          </p>
        </div>
        
      </header>
      {v.you.staff && v.status !== 'none' && (
        <p className="pl-meta pl-staff-row">
          {v.status === 'live' && <button type="button" className="btn sm ghost" disabled={busy} onClick={() => void staffAct('pause')} data-testid="pl-draft-pause">Pause</button>}
          {v.status === 'paused' && <button type="button" className="btn sm ghost" disabled={busy} onClick={() => void staffAct('resume')} data-testid="pl-draft-resume">Resume</button>}
          {v.picks > 0 && <button type="button" className="btn sm ghost danger" disabled={busy} onClick={() => void staffAct('undo')} data-testid="pl-draft-undo">Undo last pick</button>}
        </p>
      )}
      {msg && <p className="form-err" role="status">{msg}</p>}
      {mine && <p className="pl-turn" data-testid="pl-your-turn">Your pick.</p>}
      <div className="pl-draft-grid">
        <section className="pl-board" aria-label="Teams">
          {v.teams.map((t) => (
            <div key={t.id} className={`pl-dteam${v.clock?.team === t.id && !over ? ' on' : ''}`} data-testid="pl-dteam">
              <h2><i className="pl-dot" style={{ background: t.color }} aria-hidden="true" /><Link to={`/leagues/${slug}/team/${t.id}`}>{t.name}</Link>{t.away && !over && <span className="pl-tag sub">Away</span>}</h2>
              <ol>
                {t.captain && <li className="pl-cap-row">{shownName(t.captain)} <span className="muted small">Captain</span></li>}
                {t.picks.map((p, i) => <li key={i}>{shownName(p.player)}{p.auto && <span className="muted small"> auto</span>}{p.n === null && <span className="muted small"> added</span>}</li>)}
              </ol>
            </div>
          ))}
          {!v.teams.length && <p className="muted">Captains are being picked.</p>}
        </section>
        <section className="pl-pool" aria-label={over ? 'Free agents' : 'Players'}>
          <div className="pl-pool-head">
            <h2>{over ? 'Free agents' : 'Players'} <span className="muted small">{rows.length}</span></h2>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search players" data-testid="pl-pool-search" />
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
              {SORTS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </div>
          {rows.length > 0 && <div className="pl-table-wrap">
            <table className="pl-table pl-pool-table" data-testid="pl-pool">
              <thead>
                <tr>
                  <th className="pl-tn" scope="col">Player</th>
                  <th scope="col" title="Rating">Rtg</th>
                  <th scope="col" title="Ranked games">G</th>
                  <th scope="col" title="Win share">W%</th>
                  <th scope="col" title="Caps a game">Cap</th>
                  <th scope="col" title="Returns a game">Ret</th>
                  {rows.some((p) => p.nights) && <th scope="col">Nights</th>}
                  <th scope="col" aria-label="Pick" />
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 300).map((p) => (
                  <tr key={p.id} data-pid={p.id}>
                    <td className="pl-tn">{shownName(p)}{p.novice && <span className="pl-tag sub" title="Under the novice line">N</span>}</td>
                    <td className="pl-pts">{p.rating}</td>
                    <td>{p.games}</td>
                    <td>{p.win}</td>
                    <td>{p.caps}</td>
                    <td>{p.returns}</td>
                    {rows.some((x) => x.nights) && <td className="small">{(p.nights ?? []).map((d) => PL_DAYS[d].slice(0, 2)).join(' ')}</td>}
                    <td>
                      {mine && <button type="button" className="btn sm primary" disabled={busy} onClick={() => void act(`/leagues/${slug}/draft/pick`, { n: v.clock!.n, player: p.id })}>Pick</button>}
                      {over && myTeam && myTeam.open > 0 && <button type="button" className="btn sm ghost" disabled={busy} onClick={() => void act(`/leagues/${slug}/team/${myTeam.id}/add`, { player: p.id }, `${p.name} added.`).then(() => api<PlDraftView>(`${base}&pool=1&t=${tok.current}`, { fresh: true }).then(take))}>Add</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}
          {!rows.length && <p className="muted small">{q ? 'Nobody by that name.' : over ? 'No free agents.' : 'Nobody left.'}</p>}
        </section>
      </div>
    </div>
  );
}
