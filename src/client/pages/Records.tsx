/* Run records pages (shared/runs.ts): /records/<map> is one map's board (the bell's "watch their run" link lands here
 with ?watch=<account>), /records the ranking across courses and the newest first clears (a place of Play's layout,
 RecordsHub; server/courseRecords.ts), and /daily is the Today hub: the day's generated maps (server/dailyGen.ts), each with a Play
 button and its board: the gravity course, the weekly Gauntlet, the race track and the mini-game arena, plus Random
 course for endless unranked ones. */
import { useEffect, useMemo, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { isCourseId, randomCourseId } from '../../shared/course';
import { createPrivateGame } from '../lib/api';
import type { RaceBoard } from '../../server/raceRecords';
import { fmtRunTime, isCourseMap, type RunBoard } from '../../shared/runs';
import { api } from '../lib/api';
import { Link } from '../ui/bits';

import { IconPlay } from '../ui/icons';
import { MapPreview } from '../ui/MapPreview';
import { RunRecords, playForRecord } from '../ui/runRecords';
import { navigate } from '../lib/router';
import { useBuiltinMaps } from '../lib/builtinMaps';
import '../ui/runRecords.css';
import { useMe } from '../lib/me';
import { Pager } from '../ui/pager';
import { pageOf } from '../../shared/paging';
import { POINTS_LINE, type FirstClearRow, type Ranking, type RecName } from '../../shared/courseRecords';

/* the map as the server has it (a generated day's map is the step the server picked) */
function useMap(id: string) {
  const [def, setDef] = useState<MapDef | null | undefined>(undefined);
  useEffect(() => {
    setDef(undefined);
    api<{ map: MapDef }>(`/maps/${encodeURIComponent(id)}`).then((r) => setDef(r.map), () => setDef(null));
  }, [id]);
  return def;
}

export default function Records({ id }: { id: string }) {
  const def = useMap(id);
  const watch = useMemo(() => new URLSearchParams(location.search).get('watch') ?? undefined, [id]);
  if (def === undefined) return <div className="page"><p className="muted">Loading…</p></div>;
  if (!def) return <div className="page"><div className="panel games-empty"><b>No such map.</b></div></div>;
  return (
    <div className="page records-page">
      <div className="section-head">
        <div>
          <h1>{def.name}</h1>
        </div>
        {!isCourseId(def.id) && <Link to={`/map/${encodeURIComponent(def.id)}`} className="btn ghost">Map page</Link>}
      </div>
      {isCourseMap(def) && def.mode !== 'race' ? <RunRecords def={def} watch={watch} /> : <div className="panel games-empty"><b>No timed runs on this map.</b><span className="muted">Records are kept on solo course maps.</span></div>}
    </div>
  );
}

/* ---------- /records: the ranking across courses and the newest first clears (server/courseRecords.ts) ---------- */

const shortDay = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const who = (m: RecName) => (m.name ? <Link to={`/u/${encodeURIComponent(m.name)}`}>{m.display || m.name}</Link> : <span className="muted">A player</span>);

export function RecordsHub() {
  const me = useMe();
  const [page, setPage] = useState(1);
  const [r, setR] = useState<Ranking | null>(null);
  const [err, setErr] = useState(false);
  const [firsts, setFirsts] = useState<FirstClearRow[] | null>(null);
  useEffect(() => {
    let live = true;
    setErr(false);
    api<Ranking>(`/records/players?page=${page}`, { fresh: true }).then((x) => live && setR(x), () => live && setErr(true));
    return () => {
      live = false;
    };
  }, [page, me?.id]);
  useEffect(() => {
    api<{ rows: FirstClearRow[] }>('/records/firsts', { fresh: true }).then((x) => setFirsts(x.rows), () => setFirsts([]));
  }, []);
  return (
    <div className="rec-hub" data-testid="records-hub">
      <section className="panel rec-rank" data-testid="records-ranking">
        {r?.you && (
          <p className="rec-you" data-testid="records-you">You: <b>#{r.you.rank}</b> · {r.you.pts} points · {r.you.wr} {r.you.wr === 1 ? 'record' : 'records'} · {r.you.fc} {r.you.fc === 1 ? 'first clear' : 'first clears'}</p>
        )}
        {err ? <p className="muted">The ranking did not load. Try again in a moment.</p>
          : !r ? <div className="rec-skel" aria-busy="true">{Array.from({ length: 8 }, (_, i) => <div key={i} className="rec-skel-line" />)}</div>
          : !r.rows.length ? (
            <div className="rec-empty" data-testid="records-empty">
              <p>Nobody has points yet. Set a time on a course to get on the board.</p>
              <Link to="/courses?tab=uncleared" className="btn">Uncleared courses</Link>
            </div>
          ) : (
            <table className="stats rec-table">
              <thead><tr><th className="rank">#</th><th>Player</th><th className="num">Points</th><th className="num">Records</th><th className="num rec-fc">First clears</th></tr></thead>
              <tbody>
                {r.rows.map((x, i) => (
                  <tr key={`${x.rank}-${i}`} className={me && x.name === me.name ? 'mine' : undefined}>
                    <td className="rank">{x.rank}</td>
                    <td>{who(x)}</td>
                    <td className="num"><b>{x.pts}</b></td>
                    <td className="num">{x.wr}</td>
                    <td className="num rec-fc">{x.fc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        {r && <Pager info={pageOf(r.total, r.page, r.per)} onPage={setPage} label="Ranking pages" className="tight" testId="records-pager" />}
        <p className="muted small rec-how" data-testid="records-how">{POINTS_LINE}{r?.pending ? ` Scoring ${r.pending} more ${r.pending === 1 ? 'course' : 'courses'}.` : ''}</p>
      </section>
      <aside className="panel rec-firsts" data-testid="records-firsts">
        <h2>First clears</h2>
        {firsts === null ? <div className="rec-skel-line" /> : !firsts.length ? <p className="muted small">None yet.</p> : (
          <ol className="rec-first-list">
            {firsts.map((f) => (
              <li key={f.mapId}>
                <Link to={`/records/${encodeURIComponent(f.mapId)}`}><b>{f.mapName}</b></Link>
                <span className="muted small">{who(f)} · {fmtRunTime(f.ticks)}{f.at ? ` · ${f.approx ? 'about ' : ''}${shortDay(f.at)}` : ''}</span>
              </li>
            ))}
          </ol>
        )}
        <Link to="/courses?tab=uncleared" className="btn rec-unc" data-testid="records-uncleared">Uncleared courses</Link>
      </aside>
    </div>
  );
}

interface Today {
  day: string;
  course: { def: MapDef; board: RunBoard } | null;
  gauntlet: { def: MapDef; board: RunBoard } | null;
  track: { def: MapDef; board: RaceBoard; bot: number | null } | null;
  arena: { def: MapDef; game: string } | null;
}

function Top({ rows }: { rows: { name: string; ticks: number }[] }) {
  if (!rows.length) return <p className="muted small">No times yet today.</p>;
  return (
    <ol className="today-top">
      {rows.slice(0, 3).map((r, i) => <li key={i}><span>{r.name}</span><b>{fmtRunTime(r.ticks)}</b></li>)}
    </ol>
  );
}

/* The built-in gravity courses (shared/maps/courses.ts), to play on your own: a card each, shortest first, with its one
   idea, its length and par, and Play (a course room, timed like any run) and its times. Drawn once the built-in maps are
   here (they load apart from the page, lib/builtinMaps.ts). */
const parText = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
function Courses({ busy, go }: { busy: boolean; go: (f: () => Promise<unknown>) => void }) {
  const maps = useBuiltinMaps();
  if (!maps) return null;
  /* (Easy and Medium only: the hard set is the Courses page's, one tap deeper) */
  const pack = maps.COURSE_PACK.filter((c) => c.level <= 2 && maps.BUILTIN_BY_ID[c.def.id] && !maps.isRemovedBuiltin(c.def.id) && !maps.isRetiredCourse(c.def.id));
  if (!pack.length) return null;
  return (
    <section className="course-shelf" data-testid="today-courses">
      <div className="section-head"><div><h2>Courses</h2><span className="muted small">Gravity. Built-in courses to play on your own, each round one trick.</span></div></div>
      <div className="course-shelf-grid">
        {pack.map((c) => (
          <div key={c.def.id} className="panel course-tile" data-testid={`course-tile-${c.def.id}`}>
            <div className="course-tile-preview"><MapPreview def={c.def} maxW={320} maxH={110} /></div>
            <div><h3>{c.def.name}</h3><span className="muted small">{c.idea} · {c.length} · par {parText(c.par)}</span></div>
            <div className="course-tile-go">
              <button className="btn" disabled={busy} onClick={() => go(() => playForRecord(c.def.id))}><IconPlay size={16} />Play</button>
              <Link to={`/records/${encodeURIComponent(c.def.id)}`} className="small">Times</Link>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* The Today hub: the day's generated maps, the same for everyone; Random course for endless unranked ones. */
export function Daily() {
  const [d, setD] = useState<Today | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<Today>('/runs/today').then(setD, (e) => setErr((e as Error).message));
  }, []);
  const go = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setErr('');
    try {
      await f();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  /* ?random=1 (the Sandbox's Random course row): straight into a new one */
  useEffect(() => {
    if (new URLSearchParams(location.search).get('random') === '1') void go(() => playForRecord(randomCourseId()));
  }, []);
  /* one main button on the page (the daily course's); the others are plain. "All times" only when there are some */
  const card = (key: string, title: string, sub: string, def: MapDef | undefined, play: () => Promise<unknown>, body: React.ReactNode, times = false) => (
    <section className="panel today-card" data-testid={`today-${key}`}>
      <div className="today-head">
        <div><h2>{title}</h2><span className="muted small">{sub}</span></div>
        <button className={`btn${key === 'course' ? ' primary' : ''}`} disabled={!def || busy} onClick={() => void go(play)}><IconPlay size={16} />Play</button>
      </div>
      {/* drawn straight away (only four), and the arena, a squarer map with no boards under it, drawn taller */}
      {def && <div className="today-preview"><MapPreview def={def} maxW={520} maxH={key === 'arena' ? 260 : 150} eager /></div>}
      {body}
      {def && times && <Link to={key === 'track' ? `/map/${encodeURIComponent(def.id)}` : `/records/${encodeURIComponent(def.id)}`} className="small">All times</Link>}
    </section>
  );
  return (
    <div className="records-page daily-page">
      {/* (a place of Play's layout, pages/PlayShell.tsx: its title and panel are the layout's; this on its title row) */}
      
      {err && <div className="form-err">{err}</div>}
      {!d && !err && <p className="muted">Loading…</p>}
      {d && (
        <div className="today-grid">
          {card('course', 'Daily course', 'Gravity. Same for everyone today.', d.course?.def, () => playForRecord(d.course!.def.id), (
            <>
              <div className="today-facts">{d.course?.board.you && <span>Your best {fmtRunTime(d.course.board.you.ticks)}</span>}</div>
              <Top rows={(d.course?.board.top ?? []).map((r) => ({ name: r.display || r.name, ticks: r.ticks }))} />
            </>
          ), !!d.course?.board.top.length)}
          {card('gauntlet', 'Gauntlet', 'Gravity. Longer and harder, one a week.', d.gauntlet?.def, () => playForRecord(d.gauntlet!.def.id), (
            <>
              <div className="today-facts">{d.gauntlet?.board.you && <span>Your best {fmtRunTime(d.gauntlet.board.you.ticks)}</span>}</div>
              <Top rows={(d.gauntlet?.board.top ?? []).map((r) => ({ name: r.display || r.name, ticks: r.ticks }))} />
            </>
          ), !!d.gauntlet?.board.top.length)}
          {card('track', 'Race track', 'Race. Best lap and best race today.', d.track?.def, () => playForRecord(d.track!.def.id), (
            <>
              <div className="today-facts">{d.track?.bot ? <span>Beat the bot’s lap: {fmtRunTime(d.track.bot)}</span> : null}{d.track?.board.mine?.lap !== undefined && <span>Your lap {fmtRunTime(d.track.board.mine.lap)}</span>}</div>
              {/* (both boards empty: one line, not two) */}
              {d.track?.board.lap.length || d.track?.board.race.length ? (
                <div className="today-two">
                  <div><h5>Best lap</h5><Top rows={d.track?.board.lap ?? []} /></div>
                  <div><h5>Best race</h5><Top rows={d.track?.board.race ?? []} /></div>
                </div>
              ) : <Top rows={[]} />}
            </>
          ), !!(d.track?.board.lap.length || d.track?.board.race.length))}
          {card('arena', 'Arena', d.arena ? `Mini-game: ${d.arena.game}. Bring friends.` : 'Mini-game', d.arena?.def, () => createPrivateGame({ mapId: d.arena!.def.id }).then((code) => navigate(`/g/${code}`)), null)}
          { }
          {/* (off: shared/endlessLive.ts) */}
          
        </div>
      )}
      <Courses busy={busy} go={(f) => void go(f)} />
    </div>
  );
}
