/* Run records off the game (shared/runs.ts, server/runs.ts): a map's board on its map page and the records page
 (/records/<map>), the world records a player holds on their profile, and the ghost player that plays a saved run on
 the map with the game's renderer (the bell's "watch their run" link opens it). */
import { useEffect, useMemo, useRef, useState } from 'react';
import { BF_ALIVE, type PlayerInfo } from '../../shared/protocol';
import { parseMap, type MapDef } from '../../shared/map';
import { decodeGhost, fmtRunTime, ghostAt, ghostTicks, isCourseMap, runSizes, SIZE_NAME, type Ghost, type RunBoard, type RunRow } from '../../shared/runs';
import { TICK_RATE } from '../../shared/constants';
import { api } from '../lib/api';
import { savePending } from '../lib/setup';
import { markCourseTrip } from '../lib/courseTrip';
import { floorFx, getSettings } from '../lib/settings';
import { navigate } from '../lib/router';
import { useMe } from '../lib/me';
import { Link } from './bits';
import { IconPlay } from './icons';
import { Pager, usePage, usePaged } from './pager';
import { PER, pageOf } from '../../shared/paging';
import { Renderer } from '../game/render';
import { GHOST_COLORS, type RunGhostDraw } from '../game/runHud';
import './runRecords.css';
import { promptUi } from './confirmUi';
import { confirmUi } from './confirmUi';
import { CourseCard } from '../game/courseCard';
import { t } from '../../i18n/t/game';

import { FIRST_POINTS, POINTS_LINE, type BoardVersion, type RecName, type Standing } from '../../shared/courseRecords';

/* A time trial: a private game on this map, no bots, normal rules, so runs count. */
export async function playForRecord(mapId: string, from?: string) {
  const region = getSettings().region;
  const r = await api<{ code: string }>(`/rooms${region && region !== 'auto' ? `?region=${region}` : ''}`, { method: 'POST', body: { mapId } });
  savePending(r.code, { bots: false, rules: {}, listed: false });
  /* (back to this page when the run is done, lib/courseTrip.ts) */
  markCourseTrip(r.code, from);
  navigate(`/g/${r.code}`);
}

const ago = (ms: number) => {
  const d = Math.max(0, Date.now() - ms) / 1000;
  if (d < 3600) return `${Math.max(1, Math.round(d / 60))} min ago`;
  if (d < 86400) return `${Math.round(d / 3600)} h ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d > 300 * 86400 ? 'numeric' : undefined });
};

/* ---------- watching a run ---------- */

interface Watched { name: string; ghost: Ghost; color: string; main?: boolean }

/* Plays runs on the map, looping: the main one as a real ball the camera follows, the others as ghosts. */
function GhostPlayer({ def, runs, label }: { def: MapDef; runs: Watched[]; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [t, setT] = useState(0);
  const map = useMemo(() => parseMap(def), [def]);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !runs.length) return;
    
    const renderer = new Renderer(canvas);
    renderer.fxOff = floorFx(renderer.fxOff);
    renderer.zoom = 0.7;
    renderer.setMap(map);
    renderer.resize();
    const ro = new ResizeObserver(() => renderer.resize());
    ro.observe(canvas);
    const main = runs.find((r) => r.main) ?? runs[0];
    const len = Math.max(...runs.map((r) => ghostTicks(r.ghost)));
    const players = new Map<number, PlayerInfo>([[1, { id: 1, name: main.name, team: 1, bot: false, registered: true, level: 0, flair: null, skin: '', celeb: '' } as PlayerInfo]]);
    const start0 = performance.now();
    let last = start0, raf = 0, shown = -1;
    const q0 = ghostAt(main.ghost, 0) ?? { x: map.w / 2, y: map.h / 2 };
    let cam = { ...q0 };
    const feats = map.features.map(() => ({ s: 1, u: 0 }));
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      /* a second's rest at the start and the finish, then again */
      const span = len + TICK_RATE * 2;
      const tt = (((now - start0) / 1000) * TICK_RATE) % span;
      const tick = Math.max(0, Math.min(len, tt - TICK_RATE));
      const q = ghostAt(main.ghost, tick);
      const prev = ghostAt(main.ghost, Math.max(0, tick - 1));
      if (q) cam = { x: cam.x + (q.x - cam.x) * Math.min(1, dt * 6), y: cam.y + (q.y - cam.y) * Math.min(1, dt * 6) };
      const ghosts: RunGhostDraw[] = [];
      for (const r of runs) {
        if (r === main) continue;
        const g = ghostAt(r.ghost, tick);
        if (g) ghosts.push({ ...g, label: r.name, color: r.color });
      }
      const balls = q ? [{ id: 1, x: q.x, y: q.y, vx: prev ? (q.x - prev.x) * TICK_RATE : 0, vy: prev ? (q.y - prev.y) * TICK_RATE : 0, flags: BF_ALIVE, z: 0 }] : [];
      renderer.draw({ balls, renderTick: tick, you: 1, players, feats, carriers: new Map(), camera: cam, showNames: true, showFlairs: false, showLevels: false, reduceEffects: false, now, runGhosts: ghosts }, dt);
      const sec = Math.floor(tick / 6);
      if (sec !== shown) {
        shown = sec;
        setT(tick);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [map, runs]);
  return (
    <div className="ghost-player">
      <canvas ref={ref} />
      <div className="ghost-clock">{label ? <span>{label}</span> : null}<b>{fmtRunTime(t)}</b></div>
    </div>
  );
}

/* ---------- a map's board ---------- */

function Rows({ rows, you, onWatch, onTakeDown }: { rows: RunRow[]; you?: number; onWatch: (r: RunRow) => void; onTakeDown?: (r: RunRow) => void }) {
  if (!rows.length) return <p className="muted small">No times yet. Be the first.</p>;
  return (
    <table className="stats run-board">
      <tbody>
        {rows.map((r) => (
          <tr key={`${r.rank}-${r.userId}`} className={(r.members ?? [r]).some((m) => m.userId === you) ? 'mine' : undefined}>
            <td className="rank">{r.rank}</td>
            {/* (a team run: everyone on it) */}
            <td>{(r.members ?? [r]).map((m, i) => <span key={m.userId}>{i ? ', ' : ''}<Link to={`/u/${encodeURIComponent(m.name)}`}>{m.display || m.name}</Link></span>)}</td>
            <td className="time">{fmtRunTime(r.ticks)}</td>
            <td className="muted small when">{ago(r.at)}</td>
            <td><button className="btn small ghost" onClick={() => onWatch(r)}>Watch</button>{onTakeDown && <button className="link small run-takedown" data-testid="run-takedown" onClick={() => onTakeDown(r)}>{t('game.courseCard.takeDown')}</button>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: Date.now() - ms > 300 * 864e5 ? 'numeric' : undefined });
const nameOf = (m: RecName) => (m.name ? m.display || m.name : 'A player');
const NameLink = ({ m }: { m: RecName }) => (m.name ? <Link to={`/u/${encodeURIComponent(m.name)}`}>{nameOf(m)}</Link> : <>{nameOf(m)}</>);

/* an earlier version's board: its times, 25 a page, no replays (the map they were set on is gone) */
function OldBoard({ def, hash, size }: { def: MapDef; hash: string; size: number }) {
  const [page, setPage] = useState(1);
  const [d, setD] = useState<{ key: string; rows: (RecName & { rank: number; ticks: number; at: number; members?: RecName[] })[]; total: number; page: number; per: number } | null>(null);
  const key = `${def.id}|${hash}|${size}|${page}`;
  useEffect(() => {
    let live = true;
    api<NonNullable<typeof d>>(`/records/board/${encodeURIComponent(def.id)}?v=${encodeURIComponent(hash)}&size=${size}&page=${page}`).then((r) => live && setD({ ...r, key }), () => live && setD(null));
    return () => {
      live = false;
    };
  }, [key]);
  if (!d || d.key !== key) return <p className="muted small">Loading…</p>;
  return (
    <div className="run-old" data-testid="run-old">
      <p className="muted small">Times on an earlier version of this map. They stay here; the current board starts fresh.</p>
      <table className="stats run-board">
        <tbody>
          {d.rows.map((r) => (
            <tr key={r.rank}>
              <td className="rank">{r.rank}</td>
              <td>{(r.members ?? [r]).map((m, i) => <span key={i}>{i ? ', ' : ''}<NameLink m={m} /></span>)}</td>
              <td className="time">{fmtRunTime(r.ticks)}</td>
              <td className="muted small when">{day(r.at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pager info={pageOf(d.total, d.page, d.per)} onPage={setPage} label="Earlier board pages" className="tight" testId="run-old-pager" />
    </div>
  );
}

/* The records panel: the record, your best, all time and this week, Play for a record, Watch. `watch`: an
   account name whose run to open at once (the bell's link). */
export function RunRecords({ def, watch, play = true }: { def: MapDef; watch?: string; play?: boolean }) {
  const me = useMe();
  const [b, setB] = useState<RunBoard | null>(null);
  const [tab, setTab] = useState<'all' | 'week'>('all');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [watching, setWatching] = useState<{ title: string; runs: Watched[] } | null>(null);
  /* the team size on show: solo, duo, trio, quad (the map's Timed runs setting says which it keeps) */
  const [size, setSize] = useState(() => Number(new URLSearchParams(location.search).get('size')) || runSizes(def)[0] || 1);
  const [reloaded, setReloaded] = useState(0);
  const top = useRef<HTMLElement>(null);
  /* (?rpage=: the map page has comments on ?cpage=) */
  const [page, setPage] = usePage({ param: 'rpage', reset: `${tab}|${size}`, anchor: top });
  /* (a race map keeps its own lap and race boards, server/raceRecords.ts) */
  const here = isCourseMap(def) && def.mode !== 'race';
  useEffect(() => {
    if (!here) return;
    api<RunBoard>(`/runs/map/${encodeURIComponent(def.id)}?ghosts=1&size=${size}`).then(setB, () => setB(null));
  }, [def.id, me?.id, size, reloaded]);
  const maker = !!me && (me.name === def.author || !!(me as { admin?: boolean }).admin) && def.id.startsWith('u-');
  const reset = async () => {
    if (!(await confirmUi('Clear every time on this map? Its records start over.', { ok: 'Clear', danger: true }))) return;
    try {
      await api(`/runs/map/${encodeURIComponent(def.id)}`, { method: 'DELETE' });
      setReloaded((n) => n + 1);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  /* staff: a cheated or broken run comes off the board and loses its first clear (server/courseClears.ts) */
  const staff = undefined;
  const takeDown = async (r: RunRow) => {
    const reason = await promptUi(t('game.courseCard.takeDownAsk', { name: r.display || r.name }));
    if (reason === null) return;
    try {
      await api('/course/takedown', { method: 'POST', body: { mapId: def.id, name: r.name, size, reason } });
      setReloaded((n) => n + 1);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const open = async (who: string, title: string) => {
    setErr('');
    try {
      const r = await api<{ name: string; names?: string[]; ticks: number; ghost: string }>(`/runs/ghost/${encodeURIComponent(def.id)}/${encodeURIComponent(who)}?size=${size}`);
      /* (a team run: the finisher as the ball the camera follows, teammates as ghosts beside them) */
      const parts = r.ghost.split('~').map((x) => decodeGhost(x));
      const g = parts[0];
      if (!g) throw new Error('That run can’t be played.');
      const runs: Watched[] = [{ name: r.names?.[0] ?? r.name, ghost: g, color: '#fff', main: true }];
      parts.slice(1).forEach((p, i) => p && runs.push({ name: r.names?.[i + 1] ?? 'Teammate', ghost: p, color: '#ffffff' }));
      const mine = decodeGhost(b?.ghosts?.pb?.split('~')[0]), wr = decodeGhost(b?.ghosts?.wr?.split('~')[0]);
      if (b?.wr && b.wr.name !== who && wr) runs.push({ name: 'Record', ghost: wr, color: GHOST_COLORS.wr });
      if (me && me.name !== who && mine) runs.push({ name: 'Your best', ghost: mine, color: GHOST_COLORS.pb });
      setWatching({ title: `${title} · ${fmtRunTime(r.ticks)}`, runs });
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  useEffect(() => {
    if (watch && b) void open(watch, watch);
  }, [watch, !!b]);
  /* every time on the board, 25 a page from the server (/api/runs/map/<id>/list); the board's top 10 stand in while it loads */
  const listKey = `${def.id}|${tab}|${size}|${reloaded}`;
  /* the map's boards by version (an edit starts a fresh one; the old ones stay to read) */
  const [versions, setVersions] = useState<BoardVersion[] | null>(null);
  const [ver, setVer] = useState<string | null>(null);
  useEffect(() => {
    if (!here) return;
    setVer(null);
    api<{ versions: BoardVersion[] }>(`/records/versions/${encodeURIComponent(def.id)}?size=${size}`).then((r) => setVersions(r.versions), () => setVersions(null));
  }, [def.id, size, reloaded, here]);
  const [list, setList] = useState<{ key: string; rows: RunRow[]; total: number; page: number; per: number } | null>(null);
  useEffect(() => {
    if (!here) return;
    let live = true;
    api<{ rows: RunRow[]; total: number; page: number; per: number }>(`/runs/map/${encodeURIComponent(def.id)}/list?period=${tab}&size=${size}&page=${page}`)
      .then((r) => live && setList({ key: listKey, ...r }), () => {});
    return () => {
      live = false;
    };
  }, [listKey, page, here]);
  if (!here) return null;
  const fresh = list?.key === listKey ? list : null;
  const rows = fresh ? fresh.rows : tab === 'all' ? b?.top ?? [] : b?.week ?? [];
  return (
    <section className="panel run-records" data-testid="run-records" ref={top}>
      <div className="run-records-head">
        <h2>Records</h2>
        {play && <button className="btn primary" disabled={busy} onClick={async () => { setBusy(true); try { await playForRecord(def.id); } catch (e) { setErr((e as Error).message); setBusy(false); } }}><IconPlay size={16} />Play for a record</button>}
      </div>
      {/* who cleared it first, the record (its date and Watch) and your place out of everyone (game/courseCard.tsx);
          the solver bot's time (board.tas) isn't shown */}
      <CourseCard mapId={def.id} size={size} again={reloaded} signedIn={!!me} variant="page" onWatch={(name) => void open(name, name)} />
      {watching && (
        <div className="run-watch">
          <div className="run-watch-head"><b>{watching.title}</b><button className="btn small ghost" onClick={() => setWatching(null)}>Close</button></div>
          <GhostPlayer def={def} runs={watching.runs} />
        </div>
      )}
      {(b?.sizes.length ?? 0) > 1 && (
        <div className="seg run-tabs" role="tablist" aria-label="Team size" data-testid="run-sizes">
          {b!.sizes.map((n) => <button key={n} role="tab" aria-selected={size === n} className={size === n ? 'on' : ''} onClick={() => setSize(n)}>{SIZE_NAME[n]}</button>)}
        </div>
      )}
      {/* earlier versions of the map keep their boards (server/courseRecords.ts): a select once there is one */}
      {versions && versions.length > 1 && (
        <label className="run-version" data-testid="run-version">Board
          <select className="input" value={ver ?? ''} onChange={(e) => setVer(e.target.value || null)}>
            {versions.map((v) => <option key={v.hash} value={v.current ? '' : v.hash}>{v.current ? 'This version' : `Earlier${v.record ? ` · ${fmtRunTime(v.record.ticks)} · ${day(v.record.at)}` : ''}`}{` (${v.finishers} ${v.finishers === 1 ? 'time' : 'times'})`}</option>)}
          </select>
        </label>
      )}
      {ver && <OldBoard def={def} hash={ver} size={size} />}
      {/* All time / This week once there are times to split */}
      {!ver && !!b?.top.length && <div className="seg run-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>All time</button>
        <button role="tab" aria-selected={tab === 'week'} className={tab === 'week' ? 'on' : ''} onClick={() => setTab('week')}>This week</button>
      </div>}
      {ver ? null : b ? <Rows rows={rows} you={me?.id} onWatch={(r) => void open(r.name, r.display || r.name)} onTakeDown={undefined} /> : <p className="muted small">Loading…</p>}
      {fresh && !ver && <Pager info={pageOf(fresh.total, fresh.page, fresh.per)} onPage={setPage} label="Record pages" className="tight" testId="run-records-pager" />}
      {err && <div className="form-err">{err}</div>}
      <p className="muted small run-note">{size > 1 ? `${SIZE_NAME[size]} runs: ${size} teammates and nobody else on the field.` : 'Solo runs: nobody else on the field.'} Normal rules. The clock starts when you move and stops when you capture. R restarts.</p>
      {maker && <button className="link small" data-testid="run-reset" onClick={() => void reset()}>Reset records</button>}
    </section>
  );
}

/* ---------- a player's standing across courses and first clears (profile, server/courseRecords.ts) ---------- */

export function CourseStanding({ name }: { name: string }) {
  const [d, setD] = useState<Standing | null>(null);
  useEffect(() => {
    setD(null);
    api<Standing>(`/records/user/${encodeURIComponent(name)}`).then(setD, () => setD(null));
  }, [name]);
  const top = useRef<HTMLElement>(null);
  const paged = usePaged(d?.firsts ?? null, PER.rows, { param: 'fcpage', reset: name, anchor: top });
  if (!d || (!d.pts && !d.firsts.length)) return null;
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return (
    <section className="panel world-records course-standing" data-testid="course-standing" ref={top}>
      <h2>Course ranking</h2>
      {d.pts > 0 && d.rank !== null && (
        <p className="standing-line" data-testid="standing-line">
          <b className="standing-rank">#{d.rank}</b>
          <span>{n(d.pts, 'point', 'points')} · {n(d.wr, 'record', 'records')} · {n(d.top, 'top 10 place', 'top 10 places')} · {n(d.fc * FIRST_POINTS, 'first clear point', 'first clear points')}</span>
          <Link to="/records">Ranking</Link>
        </p>
      )}
      {d.firsts.length > 0 && (
        <>
          <h3 className="standing-sub">First clears <small className="muted">{d.firsts.length}</small></h3>
          <table className="stats" data-testid="standing-firsts">
            <tbody>
              {paged.shown.map((r) => (
                <tr key={r.mapId}>
                  <td><Link to={`/records/${encodeURIComponent(r.mapId)}`}>{r.mapName}</Link></td>
                  <td className="time">{fmtRunTime(r.ticks)}</td>
                  <td className="muted small">{r.at ? `${r.approx ? 'About ' : ''}${day(r.at)}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager info={paged.info} onPage={paged.setPage} label="First clear pages" className="tight" testId="standing-firsts-pager" />
        </>
      )}
      <p className="muted small standing-how">{POINTS_LINE}</p>
    </section>
  );
}

/* ---------- a player's world records (profile) ---------- */

export function WorldRecords({ name }: { name: string }) {
  const [list, setList] = useState<{ mapId: string; mapName: string; ticks: number; at: number; size?: number; partners?: string[]; daily?: boolean }[] | null>(null);
  useEffect(() => {
    setList(null);
    api<{ records: typeof list }>(`/runs/user/${encodeURIComponent(name)}`).then((r) => setList(r.records ?? []), () => setList([]));
  }, [name]);
  const top = useRef<HTMLElement>(null);
  const paged = usePaged(list, PER.rows, { param: 'wrpage', reset: name, anchor: top });
  if (!list?.length) return null;
  return (
    <section className="panel world-records" data-testid="world-records" ref={top}>
      <h2>World records <small className="muted">{list.length}</small></h2>
      <table className="stats">
        <thead><tr><th>Map</th><th>Board</th><th>Time</th><th>Set</th></tr></thead>
        <tbody>
          {paged.shown.map((r) => (
            <tr key={`${r.mapId}-${r.size ?? 1}`}>
              <td><Link to={`/records/${encodeURIComponent(r.mapId)}${(r.size ?? 1) > 1 ? `?size=${r.size}` : ''}`}>{r.mapName}</Link></td>
              <td className="muted small">{SIZE_NAME[r.size ?? 1]}{r.partners?.length ? ` with ${r.partners.join(', ')}` : ''}</td>
              <td className="time">{fmtRunTime(r.ticks)}</td>
              <td className="muted small">{new Date(r.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pager info={paged.info} onPage={paged.setPage} label="World record pages" className="tight" testId="world-records-pager" />
    </section>
  );
}

/* ---------- the map maker's setting (the editor's Map tab, Game settings) ---------- */

/* Timed runs (MapDef.timedRuns): off, course (capture the flag and neutral flag maps: start to capture, boards per team
   size) or race (Race maps: best lap and race boards, solo time trials unless it counts racing together). */
export function TimedRunsField({ def, editable, onChange }: { def: MapDef; editable: boolean; onChange: (t: MapDef['timedRuns'] | undefined) => void }) {
  const t = def.timedRuns;
  const can = def.mode === 'race' ? 'race' : def.mode === 'ctf' || def.mode === 'nf' ? 'course' : null;
  if (!can) return null;
  const sizes = t?.kind === 'course' ? t.sizes ?? [1] : [1];
  const setSizes = (n: 1 | 2 | 3 | 4, on: boolean) => {
    const next = ([1, 2, 3, 4] as const).filter((k) => (k === n ? on : sizes.includes(k)));
    if (next.length) onChange({ kind: 'course', ...(next.length === 1 && next[0] === 1 ? {} : { sizes: next }) });
  };
  return (
    <div className="tbe-timed" data-testid="map-timed-runs">
      <label>Timed runs
        <select value={t?.kind ?? 'off'} disabled={!editable} onChange={(e) => onChange(e.target.value === 'off' ? undefined : e.target.value === 'race' ? { kind: 'race' } : { kind: 'course' })}>
          <option value="off">Off</option>
          {can === 'course' && <option value="course">Course: start to capture</option>}
          {can === 'race' && <option value="race">Race: laps</option>}
        </select>
      </label>
      {t?.kind === 'course' && (
        <div className="tbe-timed-sizes" role="group" aria-label="Boards">
          {([1, 2, 3, 4] as const).map((n) => (
            <label key={n} className="chk"><input type="checkbox" checked={sizes.includes(n)} disabled={!editable} onChange={(e) => setSizes(n, e.target.checked)} />{SIZE_NAME[n]}</label>
          ))}
        </div>
      )}
      {t?.kind === 'race' && (
        <label>Lap records
          <select value={t.field ?? 'solo'} disabled={!editable} onChange={(e) => onChange({ kind: 'race', ...(e.target.value === 'any' ? { field: 'any' as const } : {}) })}>
            <option value="solo">Solo time trials</option>
            <option value="any">Racing with others too</option>
          </select>
        </label>
      )}
      {t && <p className="muted small">Times are kept once the map is published. An update starts fresh boards.</p>}
    </div>
  );
}
