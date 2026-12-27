/* /status: is the game up? (server/status.ts checks every minute; GET /api/status). One row per part players care
   about: the site's own parts, Cloud games by region and each Dedicated server by region, each Up, Slow or Down with
   since when and a 90-day strip (a cell a day, its worst state, hover for the uptime). Then every region's servers
   now (ui/serverRows.tsx, as on the Games page), players and games per region now, and past incidents. Public, linked from the footer; reads only, stores nothing in the browser. When the
   site itself is down this page can't load: has the outside monitor for that. */
import { useEffect, useState } from 'react';
import './status.css';
import { RUNS_LABEL } from '../../shared/roomRuns';
import { useHostsWake } from '../lib/joiner';
import { usePulse, usePulseNeed } from '../lib/pulse';
import { ServerRows } from '../ui/serverRows';
import { STATE_WORD, STATUS_DAYS, dayOf, incidentLine, type StatusData, type StatusGroup, type StatusPart, type StatusState } from '../../shared/status';

const GROUPS: { g: StatusGroup; title: string }[] = [
  { g: 'site', title: 'Site' },
  { g: 'cloud', title: 'Backup Servers' },
  { g: 'dedicated', title: 'Dedicated Servers' },
];
const DAY = 86_400_000;
/* a row says where its games run, "Oceania · Backup server", "US West · Los Angeles · Dedicated server"
   (shared/roomRuns.ts RUNS_LABEL); the server's own names (its alerts) stay short */
const RUNS_OF: Partial<Record<StatusGroup, string>> = { cloud: RUNS_LABEL.cloud, dedicated: RUNS_LABEL.dedicated };
const runsOfPart = (id: string) => (id.startsWith('cloud-') ? RUNS_LABEL.cloud : id.startsWith('box-') ? RUNS_LABEL.dedicated : '');
function withRuns(d: StatusData): StatusData {
  return {
    ...d,
    parts: d.parts.map((p) => (RUNS_OF[p.group] ? { ...p, label: `${p.label} · ${RUNS_OF[p.group]}` } : p)),
    incidents: d.incidents.map((i) => (runsOfPart(i.part) ? { ...i, label: `${i.label} · ${runsOfPart(i.part)}` } : i)),
  };
}

const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/* since when: a time today, else a date */
function sinceLabel(t: number, now: number) {
  return new Date(t).toDateString() === new Date(now).toDateString() ? clock(t) : new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
}
const pct = (v: number) => `${v >= 99.995 ? '100' : v.toFixed(v >= 99 ? 2 : 1)}%`;
function dur(ms: number) {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.round(m / 1440)} days`;
}

function Strip({ p, now, first }: { p: StatusPart; now: number; first: number | null }) {
  const byDay = new Map(p.days.map((d) => [d.d, d]));
  const cells = Array.from({ length: STATUS_DAYS }, (_, i) => dayOf(now - (STATUS_DAYS - 1 - i) * DAY));
  return (
    <>
      <div className="st-strip" role="img" aria-label={`${p.label}, last ${STATUS_DAYS} days${p.pct !== null ? `, ${pct(p.pct)} up` : ''}`}>
        {cells.map((d) => {
          const x = byDay.get(d);
          return <i key={d} className={x ? `st-${x.w}` : 'st-none'} title={x ? `${dayLabel(d)} UTC: ${pct(x.pct)} up${x.w !== 'up' ? `, ${STATE_WORD[x.w].toLowerCase()} at times` : ''}` : `${dayLabel(d)} UTC: not checked`} />;
        })}
      </div>
      <div className="st-strip-foot">
        <span>{p.days[0].d > cells[0] && first ? `Collecting since ${new Date(first).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : `${STATUS_DAYS} days ago`}</span>
        <span>Today</span>
      </div>
    </>
  );
}

function Row({ p, now, first }: { p: StatusPart; now: number; first: number | null }) {
  return (
    <li className="st-row" data-part={p.id} data-state={p.state}>
      <div className="st-row-head">
        <span className="stp-name">{p.label}</span>
        <span className="st-right">
          {p.pct !== null && <span className="st-pct">{pct(p.pct)}</span>}
          <span className={`st-pill st-${p.state ?? 'wait'}`}>{p.state ? STATE_WORD[p.state] : 'Collecting'}</span>
        </span>
      </div>
      {p.since !== null && <div className="st-since">since {sinceLabel(p.since, now)}</div>}
      {p.days.length ? <Strip p={p} now={now} first={first} /> : p.state && <div className="st-collecting">Collecting</div>}
    </li>
  );
}

const overallOf = (parts: StatusPart[]): { s: StatusState | 'wait'; text: string } =>
  parts.every((p) => p.state === null) ? { s: 'wait', text: 'Collecting' } : parts.some((p) => p.state === 'down') ? { s: 'down', text: 'Something is down' } : parts.some((p) => p.state === 'slow') ? { s: 'slow', text: 'Some parts are slow' } : { s: 'up', text: 'Everything is up' };

export default function Status() {
  const [data, setData] = useState<StatusData | null>(null);
  /* (the servers now: the room boxes and World's public games list, polled as the Games page does) */
  const { hosts, wake } = useHostsWake();
  usePulseNeed({ lists: ['rooms'], every: 15_000 });
  const rooms = usePulse<{ region: string; humans: number; runsOn?: string }[]>('rooms');
  const [err, setErr] = useState(false);
  useEffect(() => {
    document.title = 'Status · TagBalls';
    let dead = false;
    const load = () =>
      fetch('/api/status', { credentials: 'omit', cache: 'no-store' })
        .then((r) => (r.ok ? (r.json() as Promise<StatusData>) : Promise.reject(new Error(String(r.status)))))
        .then((d) => !dead && (setData(withRuns(d)), setErr(false)))
        .catch(() => !dead && setErr(true));
    void load();
    const t = setInterval(() => !document.hidden && void load(), 60_000);
    return () => {
      dead = true;
      clearInterval(t);
    };
  }, []);

  const now = data?.now ?? Date.now();
  const overall = data && data.parts.length ? overallOf(data.parts) : null;
  return (
    <div className="page status-page" data-testid="status-page">
      <header className="stp-head">
        <h1>Status</h1>
        {overall ? (
          <p className={`st-overall st-${overall.s}`} data-testid="status-overall"><i />{overall.text}</p>
        ) : err ? (
          <p className="st-overall st-down" data-testid="status-overall"><i />Status didn’t load</p>
        ) : data ? (
          <p className="st-overall" data-testid="status-overall">Collecting</p>
        ) : null}
        {data?.checked && <p className="st-checked">Checked {clock(data.checked)} · every minute</p>}
      </header>

      {!data ? (
        !err && <div className="st-skel" aria-busy="true" />
      ) : (
        <>
          {GROUPS.map(({ g, title }) => {
            const rows = data.parts.filter((p) => p.group === g);
            if (!rows.length) return null;
            return (
              <section key={g} className="panel st-group" data-testid={`status-${g}`}>
                <h2>{title}</h2>
                <ul className="st-rows">{rows.map((p) => <Row key={p.id} p={p} now={now} first={data.first} />)}</ul>
              </section>
            );
          })}

          {/* every region and its servers now, as the Games page shows them (ui/serverRows.tsx) */}
          <section className="panel st-group" data-testid="status-servers-now">
            <h2>Servers now</h2>
            <ServerRows hosts={hosts} rooms={rooms} wake={wake} testid="status-servers" />
          </section>

          {data.regions.length > 0 && (
            <section className="panel st-group" data-testid="status-regions">
              <h2>Playing now</h2>
              <table className="stp-table">
                <thead><tr><th>Region</th><th className="r">Players</th><th className="r">Games</th></tr></thead>
                <tbody>
                  {data.regions.map((r) => (
                    <tr key={r.region}><td>{r.label}</td><td className="r">{r.players ?? '–'}</td><td className="r">{r.games ?? '–'}</td></tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section className="panel st-group" data-testid="status-incidents">
            <h2>Past incidents</h2>
            {!data.incidents.length ? (
              <p className="muted st-none-yet">{data.first ? `None since ${new Date(data.first).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : 'None yet'}</p>
            ) : (
              <ul className="st-incidents">
                {data.incidents.map((i) => (
                  <li key={`${i.part}-${i.start}`} className={`st-inc st-${i.kind}`}>
                    <span className="st-inc-line">{incidentLine(i)}</span>
                    <span className="st-inc-when">
                      {new Date(i.start).toLocaleDateString([], { month: 'short', day: 'numeric' })}, {clock(i.start)}
                      {i.end !== null ? ` to ${clock(i.end)} (${dur(i.end - i.start)})` : `, ongoing`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
