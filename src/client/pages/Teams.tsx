/* Teams (/teams): your teams and making one (ui/teams.tsx TeamsSection), going to a team by its tag, and the
   top-rated teams (GET /api/teams/board; the full board is Leaders → Teams). */
import { RefreshButton } from '../ui/refresh';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { navigate } from '../lib/router';
import { Link } from '../ui/bits';
import { IconSearch } from '../ui/icons';
import { TeamTag, TeamsSection } from '../ui/teams';
import type { TeamBoardRow } from '../../shared/teams';
import './teamsPage.css';
import { BetaTag } from '../ui/betaTag';

/* the top teams from the last visit, shown at once while they refresh */
let topCache: TeamBoardRow[] | null = null;

export default function Teams() {
  const [top, setTop] = useState<TeamBoardRow[] | null>(topCache);
  const [tag, setTag] = useState('');
  useEffect(() => {
    api<{ rows: TeamBoardRow[] }>('/teams/board').then((r) => setTop((topCache = r.rows.slice(0, 10))), () => setTop((t) => t ?? []));
  }, []);
  const go = () => {
    const t = tag.trim().replace(/[^A-Za-z0-9]/g, '');
    if (t) navigate(`/team/${t}`);
  };
  return (
    <div className="page teams-page">
      <div className="teams-head">
        <div>
          <h1>Teams<BetaTag what="Teams" /><RefreshButton parts={['teams']} /></h1>
        </div>
      </div>
      <TeamsSection />
      {/* the top teams, with finding a team by its tag beside them; nothing ranked yet: one line */}
      <section className="panel teams-top">
        <div className="teams-top-head">
          <h2>Top teams</h2>
          <form className="teams-find" onSubmit={(e) => { e.preventDefault(); go(); }}>
            <IconSearch size={16} />
            <input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="Find by tag" maxLength={8} aria-label="Go to a team by its tag" />
            {tag.trim() && <button className="btn sm">Go</button>}
          </form>
        </div>
        {!top ? (
          <div className="skel" style={{ height: 120 }} />
        ) : top.length === 0 ? (
          <p className="muted">No ranked teams yet. Teams place after 5 scrims.</p>
        ) : (
          <ol className="teams-top-list">
            {top.map((t, i) => (
              <li key={t.tag}>
                <span className="teams-rank">{i + 1}</span>
                <TeamTag t={t} to={`/team/${t.tag}`} />
                <Link to={`/team/${t.tag}`} className="teams-name">{t.name}</Link>
                <span className="muted small">{t.wins}–{t.losses}</span>
                <b className="teams-rating">{t.rating}</b>
              </li>
            ))}
          </ol>
        )}
        {!!top?.length && <Link to="/leaders?board=teams" className="muted small teams-full">Full board</Link>}
      </section>
    </div>
  );
}
