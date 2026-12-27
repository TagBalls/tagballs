import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Link } from './bits';
import { IconCup } from './icons';
import type { PlLeagueCard } from '../../shared/playerLeague';

let kept: { league: PlLeagueCard | null } | null = null;

/* the season's line from its status (null: no season yet) */
function seasonLine(s: PlLeagueCard['season']): string {
  if (!s) return 'No season yet';
  return s.status === 'signup' ? `Season ${s.n}: sign-up open` : s.status === 'running' ? `Season ${s.n} under way` : s.status === 'done' ? `Season ${s.n} finished` : `Season ${s.n} cancelled`;
}

export function LeaguesBlock() {
  const [v, setV] = useState(kept);
  useEffect(() => {
    if (kept) return;
    let on = true;
    api<{ leagues: PlLeagueCard[]; pick: string | null }>('/leagues')
      .then((r) => {
        kept = { league: r.leagues.find((l) => l.slug === r.pick) ?? null };
        if (on) setV(kept);
      })
      .catch(() => {});
    return () => void (on = false);
  }, []);
  const l = v?.league;
  return (
    <section className="panel pl-leagues" data-testid="games-leagues" aria-label="Leagues">
      <span className="pc-ico sm" aria-hidden><IconCup size={18} /></span>
      <span className="pl-leagues-what">
        <b>Leagues</b>
        <span className="muted small" data-testid="games-leagues-line">{v ? (l ? `${l.name} · ${seasonLine(l.season)}` : 'No leagues yet') : ' '}</span>
      </span>
      {l && (
        <Link to={`/leagues/${l.slug}`} className="btn sm" data-testid="games-leagues-go">{l.season?.status === 'signup' ? 'Sign up' : 'Standings'}</Link>
      )}
    </section>
  );
}
