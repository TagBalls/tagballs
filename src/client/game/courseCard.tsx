import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { fmtRunTime, type RunResult } from '../../shared/runs';
import type { CourseClears, CourseWho } from '../../shared/courseClears';
import { t } from '../../i18n/t/game';
import { Link } from '../ui/bits';
import { T } from '../ui/T';
import './courseCard.css';

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: Date.now() - ms > 300 * 864e5 ? 'numeric' : undefined });
const gapOf = (ticks: number) => `+${fmtRunTime(Math.max(0, ticks))}`;

/* a name (or a team's names) as the profile rules allow; a link off the game */
function Who({ w, links }: { w: CourseWho; links: boolean }) {
  const list = w.members ?? [w];
  return (
    <>
      {list.map((m, i) => {
        const shown = m.name ? m.display || m.name : t('game.courseCard.aPlayer');
        return <span key={i}>{i ? ', ' : ''}{links && m.name ? <Link to={`/u/${encodeURIComponent(m.name)}`}>{shown}</Link> : shown}</span>;
      })}
    </>
  );
}
const whoText = (w: CourseWho) => (w.members ?? [w]).map((m) => (m.name ? m.display || m.name : t('game.courseCard.aPlayer'))).join(', ');

function useCourseClears(mapId: string, size: number, again: unknown) {
  const [d, setD] = useState<CourseClears | null>(null);
  useEffect(() => {
    let live = true;
    api<CourseClears>(`/course/${encodeURIComponent(mapId)}?size=${size}`, { fresh: true }).then((x) => live && setD(x), () => live && setD(null));
    return () => {
      live = false;
    };
  }, [mapId, size, again]);
  return d;
}

/* `res`: the run that just finished, as home base answered it (its new best or record); `signedIn`: false shows the
   sign-in line; `variant`: 'game' over the field, 'end' on the end screen, 'page' on the map page */
export function CourseCard({ mapId, size = 1, res, again, signedIn = true, variant, onWatch }: { mapId: string; size?: number; res?: RunResult; again?: unknown; signedIn?: boolean; variant: 'game' | 'end' | 'page'; onWatch?: (name: string) => void }) {
  const d = useCourseClears(mapId, size, again);
  if (!d) return null;
  const links = variant === 'page';
  const you = d.you;
  const holds = !!you && you.place === 1 && !you.held;
  /* (the map page: the record's date and its replay beside it) */
  const recName = d.record?.name ?? null;
  /* this run: the first clear ever (your first time saved, and you are the first), a new record, a new best */
  const firstNow = !!res?.ok && res.pb && res.prevPb === undefined && d.youFirst && d.finishers >= 1 && !!d.first && d.first.at !== undefined && Math.abs((you?.at ?? 0) - d.first.at) < 1;
  const badge = res?.ok ? (res.wr ? t('game.courseCard.newRecord') : firstNow ? t('game.courseCard.firstNew') : res.pb && res.prevPb !== undefined ? t('game.courseCard.newBest') : null) : null;
  return (
    <section className={`course-card v-${variant}${badge ? ' cheer' : ''}`} data-testid="course-card" aria-label={t('game.courseCard.title')}>
      {badge && <div className={`course-badge${res?.wr ? ' wr' : ''}`} data-testid="course-badge" role="status">{badge}</div>}
      <div className="course-first" data-testid="course-first">
        {d.first ? (
          <>
            <span className="course-k">{d.youFirst ? t('game.courseCard.firstYou') : <T m={t.rich('game.courseCard.first', { name: <b><Who w={d.first} links={links} /></b> }, {})} />}</span>
            {/* (a rebuilt date: the clear is that old or older) */}
            {d.first.at !== undefined && <span className="course-when" data-testid="course-first-when">{d.first.approx ? t('game.courseCard.about', { day: day(d.first.at) }) : day(d.first.at)}</span>}
          </>
        ) : <span className="course-k">{t('game.courseCard.noClears')}</span>}
      </div>
      {d.record && (
        <div className="course-row" data-testid="course-record">
          <span className="course-k">{t('game.courseCard.record')}</span>
          <b className="course-time">{fmtRunTime(d.record.ticks)}</b>
          <span className="course-sub">{holds ? t('game.courseCard.youHold') : <T m={t.rich('game.courseCard.recordBy', { name: <Who w={d.record} links={links} /> }, {})} />}{links && d.record.at !== undefined && <span className="course-when"> · {day(d.record.at)}</span>}</span>
          {onWatch && recName && <button type="button" className="btn small ghost course-watch" data-testid="course-watch" onClick={() => onWatch(recName)}>Watch</button>}
        </div>
      )}
      {you ? (
        <div className="course-row you" data-testid="course-you">
          <span className="course-k">{t('game.courseCard.you')}</span>
          <b className="course-time">{fmtRunTime(you.ticks)}</b>
          <span className="course-sub">
            {/* (a held run: waiting for staff, so no place yet) */}
            {you.held ? <b data-testid="course-pending">Waiting for review</b> : <b data-testid="course-place">{t('game.courseCard.place', { place: you.place, n: d.finishers })}</b>}
            {!holds && !you.held && d.record && <span> · {t('game.courseCard.behindRecord', { gap: gapOf(you.ticks - d.record.ticks) })}</span>}
            {!you.held && you.above && you.above.place > 1 && <span> · {t('game.courseCard.ahead', { gap: gapOf(you.ticks - you.above.ticks), name: whoText(you.above), place: you.above.place })}</span>}
          </span>
        </div>
      ) : !signedIn ? <p className="course-note">{t('game.courseCard.signIn')}</p> : null}
      {d.finishers > 0 && <p className="course-note" data-testid="course-finishers">{t('game.courseCard.finishers', { n: d.finishers })}</p>}
    </section>
  );
}
