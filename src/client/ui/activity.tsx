/* Home page: what players have been up to lately (levels, flairs, hat tricks, streaks, rating milestones, new maps).
   Real events only, newest first; new lines slide in at the top as they happen. */
/* (its rules from styles.css: first-load CSS split) */
import './activity.styles.css';
import { quietTab } from '../lib/pulse';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { Flair, Link } from './bits';
import { PlusIcon } from './storebits';

interface Row {
  id: number;
  at: number;
  kind: 'level' | 'flair' | 'hattrick' | 'streak' | 'map' | 'rating' | 'leader' | 'cup';
  name: string;
  displayName: string | null;
  flair: string | null;
  plus: boolean;
  text: string;
  link?: string;
}

const KIND_ICON: Record<Row['kind'], string> = { level: '▲', flair: '★', hattrick: '⚑', streak: '⚡', rating: '◆', map: '✎', leader: '♛', cup: '♛' };

const ago = (t: number) => {
  const s = Math.max(1, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
};

export function ActivityFeed() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const seen = useRef<Set<number>>(new Set());
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  useEffect(() => {
    let alive = true;
    const load = () =>
      api<{ rows: Row[] }>('/activity')
        .then((r) => {
          if (!alive) return;
          const isFirst = seen.current.size === 0;
          const added = new Set(r.rows.filter((x) => !seen.current.has(x.id)).map((x) => x.id));
          r.rows.forEach((x) => seen.current.add(x.id));
          setFresh(isFirst ? new Set() : added);
          setRows(r.rows);
        })
        .catch(() => alive && setRows((v) => v ?? []));
    void load();
    const t = setInterval(() => !quietTab() && load(), 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  if (!rows) return <div className="panel activity skel" style={{ height: 220 }} />;
  return (
    <section className="panel activity" aria-label="Latest">
      <div className="activity-head">
        <h2>Latest</h2>
        <span className="muted small">Levels, flairs, streaks and new maps</span>
      </div>
      {rows.length === 0 ? (
        <p className="muted small">Nothing yet. Milestones from games show up here.</p>
      ) : (
        <ul>
          {rows.slice(0, 12).map((r) => (
            <li key={r.id} className={`activity-row k-${r.kind}${fresh.has(r.id) ? ' fresh' : ''}`}>
              <span className="activity-ico" aria-hidden>{KIND_ICON[r.kind]}</span>
              <span className="activity-text">
                <Link to={`/u/${encodeURIComponent(r.name)}`} className="activity-who">
                  <Flair id={r.flair} size={14} />
                  {r.plus && <PlusIcon size={11} />}
                  {r.displayName || r.name}
                </Link>{' '}
                {r.link ? <Link to={r.link} className="activity-link">{r.text}</Link> : r.text}
              </span>
              <time className="muted small">{ago(r.at)}</time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
