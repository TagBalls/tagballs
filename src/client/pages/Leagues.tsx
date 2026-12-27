import { Suspense, lazy, useEffect, useState } from 'react';
import { api, shownName } from '../lib/api';
import { useMe } from '../lib/me';
import { navigate, onNavigate } from '../lib/router';
import { Flair, Link } from '../ui/bits';

import { page as pageTitle } from '../../shared/seoCore';
import { PL_TIER_KEYS, tierWord } from '../../shared/playerLeagueDraft';
import { PL_DAYS, PL_SLUG_ALIAS, nightAt, type PlHome, type PlLeagueCard, type PlLeagueView, type PlMatchPage, type PlMatchView, type PlPlayer, type PlSchedule, type PlSeasonView, type PlStandingView, type PlTeamLite, type PlTeamPage } from '../../shared/playerLeague';
import './leagues.css';

/* The tiers follow the season: its view carries `tiers` only when it runs them (opened while the tiers switch was on,
   kept until it ends: shared/playerLeaguesTiersLive.ts), so a season without them shows L1's pages whatever the switch
   says, and one with them keeps its tier switcher and draft page even after the switch is turned off. */
/* the draft room: its own chunk (the server answers 404 for a season without tiers) */
const Draft = lazy(() => import('./LeaguesDraft'));
/* the tier in the address (?tier=minor); the server reads it as 0 for a season without tiers */
const tierInUrl = () => Math.max(0, (PL_TIER_KEYS as readonly string[]).indexOf(new URLSearchParams(location.search).get('tier') ?? ''));
const tierQ = (t: number) => (t > 0 ? `?tier=${PL_TIER_KEYS[t]}` : '');

/* a match's time: the weekday within the next 6 days, else the date */
const time = (t: number) => new Date(t).toLocaleString([], Math.abs(t - Date.now()) < 6 * 864e5 ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const dateTime = (t: number) => new Date(t).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
/* "Sundays 8:00 PM" in your own zone, from the league's night in its zone */
function nightLine(l: PlLeagueView) {
  const t = nightAt(Date.now(), l.night, l.hour, l.minute, l.tz);
  const d = new Date(t);
  return `${PL_DAYS[d.getDay()]}s ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}
const seasonWord = (s: PlSeasonView) => `Season ${s.n}`;
const kindWord = (m: PlMatchView) => (m.kind === 'final' ? 'Final' : m.kind === 'third' ? 'Third place' : null);

function useTitle(t: string | null) {
  useEffect(() => {
    if (t) document.title = pageTitle(t);
  }, [t]);
}

/* loads a league path, again every `every` ms while `live` says so; bump to reload now */
function useLoad<T>(path: string | null, live: (d: T) => boolean, every = 20_000): { data: T | null; err: string; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState('');
  const [bump, setBump] = useState(0);
  useEffect(() => {
    if (!path) return;
    let on = true, t: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const d = await api<T>(path, { fresh: true });
        if (!on) return;
        setData(d);
        setErr('');
        if (live(d)) t = setTimeout(load, every);
      } catch (e) {
        if (on) setErr((e as Error).message || 'Could not load.');
      }
    };
    void load();
    return () => {
      on = false;
      if (t) clearTimeout(t);
    };
  }, [path, bump]);
  return { data, err, reload: () => setBump((n) => n + 1) };
}

function TeamName({ t, slug }: { t: PlTeamLite | null; slug: string }) {
  if (!t) return <span className="muted">To be decided</span>;
  return (
    <Link to={`/leagues/${slug}/team/${t.id}`} className="pl-team">
      <i className="pl-dot" style={{ background: t.color }} aria-hidden="true" />
      <span>{t.name}</span>
    </Link>
  );
}

function Who({ p }: { p: PlPlayer }) {
  if (p.name === 'Deleted player') return <span className="muted">Deleted player</span>;
  return (
    <span className="pl-who">
      <Flair id={p.flair} size={15} />
      <Link to={`/u/${encodeURIComponent(p.name)}`}>{shownName(p)}</Link>
    </span>
  );
}

/* one match in a list: teams, the games won or the time, Join or Watch while live */
function MatchRow({ m, slug }: { m: PlMatchView; slug: string }) {
  const played = m.games.some((g) => g.status === 'done');
  const kind = kindWord(m);
  return (
    <li className={`pl-match${m.status === 'live' ? ' live' : ''}`}>
      <span className="pl-mside a"><TeamName t={m.a} slug={slug} /></span>
      <Link to={`/leagues/${slug}/match/${m.id}`} className="pl-score" aria-label="Match page">
        {played ? `${m.wins[0]} - ${m.wins[1]}` : m.status === 'live' ? 'Live' : time(m.at)}
      </Link>
      <span className="pl-mside b"><TeamName t={m.b} slug={slug} /></span>
      <span className="pl-act">
        {kind && <span className="muted small">{kind}</span>}
        {m.join && <Link to={m.join} className="btn sm primary">Join</Link>}
        {m.watch && <Link to={m.watch} className="btn sm ghost">Watch</Link>}
      </span>
    </li>
  );
}

function Standings({ rows, slug }: { rows: PlStandingView[]; slug: string }) {
  return (
    <div className="pl-table-wrap">
      <table className="pl-table" data-testid="pl-standings">
        <thead>
          <tr>
            <th className="pl-n" scope="col">#</th>
            <th className="pl-tn" scope="col">Team</th>
            <th scope="col" title="Played">P</th>
            <th scope="col" title="Wins">W</th>
            <th scope="col" title="Overtime wins">OTW</th>
            <th scope="col" title="Overtime losses">OTL</th>
            <th scope="col" title="Losses">L</th>
            <th scope="col" title="Points">Pts</th>
            <th scope="col" title="Cap difference">+/-</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.team}>
              <td className="pl-n">{i + 1}{r.tied ? <span className="pl-tied" title="Level on every tiebreak: placed by the season draw">*</span> : null}</td>
              <td className="pl-tn"><TeamName t={{ id: r.team, name: r.name, color: r.color }} slug={slug} /></td>
              <td>{r.played}</td>
              <td>{r.w}</td>
              <td>{r.otw}</td>
              <td>{r.otl}</td>
              <td>{r.l}</td>
              <td className="pl-pts">{r.pts}</td>
              <td>{r.diff > 0 ? `+${r.diff}` : r.diff}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* the league and tier switches in Play's title row (the tier one only for a season with more than one tier) */
function Switches({ slug, season, tier, base }: { slug: string; season: PlSeasonView | null; tier: number; base?: string }) {
  if (!season?.tiers || season.tiers.length < 2) return null;
  return (
    null
  );
}
/* the column's heading: a tier's own initials where the league has them (mLTB), else the league's, the long form once
   (an h2: the page's h1 is Play's title row, Leagues) */
export function LeagueTitle({ l, season, tier }: { l: PlLeagueView; season: PlSeasonView | null; tier: number }) {
  const t = season?.tiers?.[tier];
  const name = t?.short ?? l.name, long = t?.long ?? l.long;
  return <h2 className="pl-name">{name}{long && <span className="pl-long">{long}</span>}</h2>;
}
/* "Minor league · " before a meta line when the season has tiers and the title doesn't name the tier */
const tierLead = (season: PlSeasonView | null, tier: number) => (season?.tiers && season.tiers.length > 1 && !season.tiers[tier]?.short ? `${tierWord(tier)} · ` : '');

function Missing({ err }: { err: string }) {
  return (
    <div className="pl-page">
      <p className="form-err">{err}</p>
      <Link to="/leagues">All leagues</Link>
    </div>
  );
}

/* ---------- sign-up ---------- */

function SignUp({ home, slug, onDone }: { home: PlHome; slug: string; onDone: (h: PlHome) => void }) {
  const me = useMe();
  const you = home.you;
  const [open, setOpen] = useState(false);
  const [nights, setNights] = useState<number[]>(you?.nights.length ? you.nights : [home.league.night]);
  const [captain, setCaptain] = useState(!!you?.captain);
  const [noviceOnly, setNoviceOnly] = useState(!!you?.noviceOnly);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const s = home.season!;
  const send = async (path: 'signup' | 'leave') => {
    setBusy(true);
    setErr('');
    try {
      const h = await api<PlHome>(`/leagues/${slug}/${path}`, { method: 'POST', body: path === 'signup' ? { nights, captain, ...(you?.novice ? { noviceOnly } : {}) } : {} });
      setOpen(false);
      onDone(h);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!me) return <p className="pl-meta"><Link to={`/account?next=/leagues/${slug}`}>Sign in</Link> to sign up for {seasonWord(s)}.</p>;
  return (
    <div className="pl-signup">
      <p className="pl-meta">
        {you?.held ? <>Your sign-up is waiting for a League manager.</> : you?.signedUp ? <>You’re signed up for {seasonWord(s)}.</> : you?.why ? <>{you.why}</> : <>{seasonWord(s)} sign-ups are open.</>}
        {!you?.why && <button type="button" className={`btn sm ${you?.signedUp ? 'ghost' : 'primary'}`} onClick={() => setOpen((o) => !o)} data-testid="pl-signup-open">{you?.signedUp ? 'Change' : 'Sign up'}</button>}
        {you?.signedUp && <button type="button" className="btn sm ghost" disabled={busy} onClick={() => void send('leave')}>Leave</button>}
      </p>
      {open && (
        <form className="pl-signup-form panel" onSubmit={(e) => { e.preventDefault(); void send('signup'); }}>
          <fieldset>
            <legend>Nights you can play</legend>
            {PL_DAYS.map((d, i) => (
              <label key={d} className="pl-check"><input type="checkbox" checked={nights.includes(i)} onChange={(e) => setNights(e.target.checked ? [...nights, i] : nights.filter((x) => x !== i))} />{d.slice(0, 3)}</label>
            ))}
          </fieldset>
          <label className="pl-check"><input type="checkbox" checked={captain} onChange={(e) => setCaptain(e.target.checked)} />I can captain</label>
          {you?.novice && home.season?.tiers && <label className="pl-check"><input type="checkbox" checked={noviceOnly} onChange={(e) => setNoviceOnly(e.target.checked)} data-testid="pl-novice-only" />Novice league only</label>}
          <button className="btn sm primary" disabled={busy} data-testid="pl-signup-save">{you?.signedUp ? 'Save' : 'Sign up'}</button>
        </form>
      )}
      {err && <p className="form-err">{err}</p>}
    </div>
  );
}

/* ---------- the pages ---------- */

function Home({ slug }: { slug: string }) {
  const tier = tierInUrl();
  const { data, err, reload } = useLoad<PlHome>(`/leagues/${slug}${tierQ(tier)}`, (d) => d.season?.status === 'running');
  const [home, setHome] = useState<PlHome | null>(null);
  useEffect(() => setHome(data), [data]);
  useTitle(home ? home.league.long || home.league.name : null);
  if (err && !home) return <Missing err={err} />;
  if (!home) return <div className="page-loading" aria-busy="true" />;
  const s = home.season, you = home.you, l = home.league;
  const yourMatch = you?.match;
  const tv = s?.tiers?.[home.tier];
  const night = tv && home.tier > 0 ? { ...l, night: s!.settings.nights[home.tier - 1] ?? l.night } : l;
  const champ = tv ? tv.champion : s?.champion;
  /* (no season: no meta line; the column's one empty line says so, sweep SW-7) */
  const meta = !s ? '' : tierLead(s, home.tier) + (s.status === 'signup'
      ? `${seasonWord(s)} · ${nightLine(night)}`
      : s.status === 'running'
        ? `${seasonWord(s)} · Week ${s.week} of ${s.weeks} · ${nightLine(night)}`
        : s.status === 'done'
          ? `${seasonWord(s)} · ${champ ? `Champion: ${champ.name}` : 'Over'}`
          : `${seasonWord(s)} was called off.`);
  const draftOn = !!s?.tiers && s.status === 'signup' && s.tiers.some((t) => t.draft);
  return (
    <div className="pl-page" data-testid="pl-home">
      <header className="pl-head">
        <div className="pl-title">
          <LeagueTitle l={l} season={s} tier={home.tier} />
          {yourMatch && s?.status === 'running' ? (
            <p className="pl-meta" data-testid="pl-your-match">
              Your match: {yourMatch.status === 'live' ? 'now' : time(yourMatch.at)} vs {(yourMatch.a?.id === you?.team?.id ? yourMatch.b : yourMatch.a)?.name ?? 'to be decided'}
              {yourMatch.join && <> · <Link to={yourMatch.join}>Join</Link></>}
            </p>
          ) : (meta || draftOn) && (
            <p className="pl-meta">
              {meta}
              {draftOn && <Link to={`/leagues/${slug}/draft${tierQ(home.tier)}`} className="btn sm primary pl-draft-btn" data-testid="pl-draft-link">{s!.tiers!.some((t) => t.draft === 'live' || t.draft === 'paused') ? 'Draft is on' : 'Draft'}</Link>}
            </p>
          )}
        </div>
        <Switches slug={slug} season={s} tier={home.tier} />
      </header>
      {s?.status === 'signup' && !draftOn && <SignUp home={home} slug={slug} onDone={(h) => { setHome(h); reload(); }} />}
      {s?.status === 'done' && home.standings.length > 0 && <h2 className="pl-cap">Regular season</h2>}
      {home.standings.length ? <Standings rows={home.standings} slug={slug} /> : (
        <p className="pl-empty muted">{!s ? 'No season yet. Check back soon.' : s.status === 'signup' ? (s.signups ? `${s.signups} signed up. Teams come when sign-ups close.` : 'Nobody has signed up yet.') : 'No teams.'}</p>
      )}
      {s?.status === 'running' && home.matches.length > 0 && (
        <section className="pl-sec">
          <h2>Week {s.week}</h2>
          <ul className="pl-matches">{home.matches.map((m) => <MatchRow key={m.id} m={m} slug={slug} />)}</ul>
        </section>
      )}
      <nav className="pl-links">
        {s && s.weeks > 0 && <Link to={`/leagues/${slug}/schedule${tierQ(home.tier)}`}>Schedule</Link>}
        {s?.tiers && s.tiers.some((t) => t.draft) && !draftOn && <Link to={`/leagues/${slug}/draft${tierQ(home.tier)}`}>Draft</Link>}
        {you?.team && <Link to={`/leagues/${slug}/team/${you.team.id}`}>Your team</Link>}
      </nav>
    </div>
  );
}

function Schedule({ slug }: { slug: string }) {
  const tier = tierInUrl();
  const { data, err } = useLoad<PlSchedule>(`/leagues/${slug}/schedule${tierQ(tier)}`, (d) => d.season?.status === 'running');
  useTitle(data ? `${data.league.name} schedule` : null);
  if (err && !data) return <Missing err={err} />;
  if (!data) return <div className="page-loading" aria-busy="true" />;
  const s = data.season;
  return (
    <div className="pl-page" data-testid="pl-schedule">
      <header className="pl-head">
        <div className="pl-title">
          <h2 className="pl-name">Schedule</h2>
          <p className="pl-meta"><Link to={`/leagues/${slug}${tierQ(data.tier)}`}>{s?.tiers?.[data.tier]?.short ?? data.league.name}</Link>{s ? ` · ${tierLead(s, data.tier)}${seasonWord(s)}` : ''}</p>
        </div>
        <Switches slug={slug} season={s} tier={data.tier} base="/schedule" />
      </header>
      {!data.weeks.length ? <p className="pl-empty muted">No matches yet.</p> : data.weeks.map((w) => (
        <section key={w.week} className="pl-sec">
          <h2>Week {w.week} <span className="muted small">{dateTime(w.at)}</span></h2>
          <ul className="pl-matches">{w.matches.map((m) => <MatchRow key={m.id} m={m} slug={slug} />)}</ul>
        </section>
      ))}
    </div>
  );
}

function TeamPage({ slug, id }: { slug: string; id: string }) {
  const { data, err, reload } = useLoad<PlTeamPage>(`/leagues/${slug}/team/${id}`, () => false);
  const [name, setName] = useState<string | null>(null);
  const [nerr, setNerr] = useState('');
  const [co, setCo] = useState<string | null>(null);
  useTitle(data?.team.name ?? null);
  if (err && !data) return <Missing err={err} />;
  if (!data) return <div className="page-loading" aria-busy="true" />;
  const t = data.team, r = data.row;
  const place = r ? (data.season.status === 'done' ? 'Regular season' : 'Now') : '';
  const saveCo = async () => {
    try {
      await api(`/leagues/${slug}/team/${t.id}/co`, { method: 'POST', body: { name: co } });
      setCo(null);
      setNerr('');
      reload();
    } catch (e) {
      setNerr((e as Error).message);
    }
  };
  const rename = async () => {
    try {
      await api(`/leagues/${slug}/team/${t.id}/name`, { method: 'POST', body: { name } });
      setName(null);
      setNerr('');
      reload();
    } catch (e) {
      setNerr((e as Error).message);
    }
  };
  return (
    <div className="pl-page" data-testid="pl-team">
      <header className="pl-head">
        <div className="pl-title">
          <h2 className="pl-name"><i className="pl-dot big" style={{ background: t.color }} aria-hidden="true" />{t.name}</h2>
          <p className="pl-meta">
            <Link to={`/leagues/${slug}`}>{data.league.name}</Link> · {seasonWord(data.season)}
            {r && ` · ${place} ${r.pts} pts, ${r.w + r.otw}-${r.l + r.otl}`}
            {data.canRename && name === null && <button type="button" className="btn sm ghost" onClick={() => setName(t.name)}>Rename</button>}
            {data.canCo && co === null && <button type="button" className="btn sm ghost" onClick={() => setCo(t.players.find((p) => p.id === t.co)?.name ?? '')}>Co-captain</button>}
          </p>
        </div>
      </header>
      {name !== null && (
        <form className="pl-rename" onSubmit={(e) => { e.preventDefault(); void rename(); }}>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} aria-label="Team name" />
          <button className="btn sm primary">Save</button>
          <button type="button" className="btn sm ghost" onClick={() => setName(null)}>Cancel</button>
          {nerr && <span className="form-err">{nerr}</span>}
        </form>
      )}
      {co !== null && (
        <form className="pl-rename" onSubmit={(e) => { e.preventDefault(); void saveCo(); }}>
          <select value={co} onChange={(e) => setCo(e.target.value)} aria-label="Co-captain">
            <option value="">None</option>
            {t.players.filter((p) => p.id !== t.captain && p.id).map((p) => <option key={p.id} value={p.name}>{shownName(p)}</option>)}
          </select>
          <button className="btn sm primary">Save</button>
          <button type="button" className="btn sm ghost" onClick={() => setCo(null)}>Cancel</button>
          {nerr && name === null && <span className="form-err">{nerr}</span>}
        </form>
      )}
      <div className="pl-cols">
        <section className="pl-sec">
          <h2>Roster</h2>
          {t.players.length ? (
            <ul className="pl-roster">
              {t.players.map((p) => (
                <li key={p.id}><Who p={p} />{p.id === t.captain && <span className="pl-tag">Captain</span>}{!!t.co && p.id === t.co && <span className="pl-tag">Co-captain</span>}{p.role === 'sub' && <span className="pl-tag sub">Sub</span>}</li>
              ))}
            </ul>
          ) : <p className="muted">No players.</p>}
        </section>
        <section className="pl-sec">
          <h2>Matches</h2>
          {data.matches.length ? <ul className="pl-matches">{data.matches.map((m) => <MatchRow key={m.id} m={m} slug={slug} />)}</ul> : <p className="muted">No matches yet.</p>}
        </section>
      </div>
    </div>
  );
}

function MatchPage({ slug, id }: { slug: string; id: string }) {
  const { data, err } = useLoad<PlMatchPage>(`/leagues/${slug}/match/${id}`, (d) => d.match.status !== 'done', 10_000);
  const m = data?.match;
  useTitle(m ? `${m.a?.name ?? 'To be decided'} vs ${m.b?.name ?? 'To be decided'}` : null);
  if (err && !data) return <Missing err={err} />;
  if (!data || !m) return <div className="page-loading" aria-busy="true" />;
  const winnerName = (w: 'a' | 'b' | null) => (w === 'a' ? m.a?.name : w === 'b' ? m.b?.name : null);
  return (
    <div className="pl-page" data-testid="pl-match">
      <header className="pl-head">
        <div className="pl-title">
          <h2 className="pl-name pl-vs"><TeamName t={m.a} slug={slug} /><span className="muted">vs</span><TeamName t={m.b} slug={slug} /></h2>
          <p className="pl-meta">
            <Link to={`/leagues/${slug}`}>{data.league.name}</Link> · {kindWord(m) ?? `Week ${m.week}`} · {dateTime(m.at)}
            {m.games.some((g) => g.status === 'done') && ` · ${m.wins[0]} - ${m.wins[1]}`}
            {m.join && <> · <Link to={m.join}>Join</Link> · <Link to={m.watch!}>Watch</Link></>}
          </p>
        </div>
      </header>
      <section className="pl-sec">
        <h2>Games</h2>
        {m.games.length ? (
          <ol className="pl-games">
            {m.games.map((g) => (
              <li key={g.id} className={g.status}>
                <span className="pl-gn">{g.decider ? 'Decider' : `Game ${g.n}`}</span>
                <span className="muted pl-map">{g.mapName}</span>
                <span className="pl-gs">
                  {g.status === 'live' ? 'Live' : g.status === 'void' ? 'Void' : g.forfeit === 'both' ? 'Nobody showed' : g.forfeit ? `${winnerName(g.winner)} by forfeit` : g.score ? `${g.score[0]} - ${g.score[1]}${g.ot ? ' OT' : ''}` : ''}
                </span>
                <span className="pl-gw">{g.status === 'done' && !g.forfeit && winnerName(g.winner)}{g.manual && <span className="muted small"> set by staff</span>}</span>
                {g.join && <span className="pl-act"><Link to={g.join} className="btn sm primary">Join</Link><Link to={g.watch!} className="btn sm ghost">Watch</Link></span>}
              </li>
            ))}
          </ol>
        ) : <p className="muted">Starts {dateTime(m.at)}.</p>}
      </section>
      <div className="pl-cols">
        {data.rosters.map((t, i) => (
          <section key={i} className="pl-sec">
            <h2>{t ? t.name : 'To be decided'}</h2>
            {t && <ul className="pl-roster">{t.players.map((p) => <li key={p.id}><Who p={p} />{p.id === t.captain && <span className="pl-tag">Captain</span>}{p.role === 'sub' && <span className="pl-tag sub">Sub</span>}</li>)}</ul>}
          </section>
        ))}
      </div>
    </div>
  );
}

function Moved({ to }: { to: string }) {
  useEffect(() => navigate(to, true), [to]);
  return <div className="page-loading" aria-busy="true" />;
}

/* /leagues: your region's league */
function Pick() {
  const [err, setErr] = useState('');
  useEffect(() => {
    let on = true;
    api<{ leagues: PlLeagueCard[]; pick: string | null }>('/leagues')
      .then((r) => on && (r.pick ? navigate(`/leagues/${r.pick}`, true) : setErr('No leagues yet.')))
      .catch((e) => on && setErr((e as Error).message));
    return () => void (on = false);
  }, []);
  return err ? <div className="pl-page"><p className="pl-empty muted">{err}</p></div> : <div className="page-loading" aria-busy="true" />;
}

/* the address's query (?tier=): the app's router follows the path only */
function useSearch() {
  const [q, setQ] = useState(location.search);
  useEffect(() => onNavigate(() => setQ(location.search)), []);
  return q;
}

export default function Leagues({ path }: { path: string }) {
  const q = useSearch();
  const m = /^\/leagues(?:\/([a-z0-9-]{1,16})(?:\/(schedule|draft|team\/(\d+)|match\/(\d+)))?)?\/?$/.exec(path);
  if (!m) return <Missing err="That page doesn’t exist." />;
  const [, slug, sub, team, match] = m;
  if (!slug) return <Pick />;
  /* the first addresses (/leagues/na, /leagues/eu) and /leagues/oc open the league's own */
  if (PL_SLUG_ALIAS[slug]) return <Moved to={path.replace(/^\/leagues\/[a-z0-9-]+/, `/leagues/${PL_SLUG_ALIAS[slug]}`) + location.search} />;
  if (sub === 'schedule') return <Schedule key={slug + q} slug={slug} />;
  if (sub === 'draft') return <Suspense fallback={<div className="page-loading" aria-busy="true" />}><Draft key={slug + q} slug={slug} /></Suspense>;
  if (team) return <TeamPage key={path} slug={slug} id={team} />;
  if (match) return <MatchPage key={path} slug={slug} id={match} />;
  return <Home key={slug + q} slug={slug} />;
}
