/* The match page (/m/<id>): a saved game's score over time, everyone's stats (server/matchStats.ts) and the timeline
   of caps, grabs, pops and returns; a ranked match also its ranked block above the stats (ui/rankedMatchBlock.tsx). */
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { fmtDuration, Link } from '../ui/bits';
import { IconTrophy } from '../ui/icons';
import { MODE_LABEL, type MapMode } from '../../shared/map';
import { TEAM_BLUE, TEAM_RED, TICK_RATE, teamName, type Team } from '../../shared/constants';
import { EV, MATCH_COLS, type MatchCol, type MatchDetail, type MatchEvent, type MatchPlayer } from '../../shared/matchStats';
import '../ui/stats.css';

import { Pager, usePaged } from '../ui/pager';
import { PER } from '../../shared/paging';
import { capName, capsAreCaps } from '../game/capNames';
import { t } from '../../i18n/t/game';
import { RankedMatchBlock } from '../ui/rankedMatchBlock';

/* the table's columns: label, stat, kind (r rating, n count, t seconds, b count that's bad), starts a group, tip */
type Kind = 'r' | 'n' | 't' | 'b';
const COLS: [string, MatchCol, Kind, boolean?, string?][] = [
  ['Score', 'score', 'r'], ['O', 'off', 'r', false, 'Offense'], ['D', 'def', 'r', false, 'Defense'], ['S', 'sup', 'r', false, 'Support'],
  ['Caps', 'captures', 'n', true], ['Assists', 'assists', 'n', false, 'A teammate capped soon after you returned, handed off or blocked for them'],
  ['Grabs', 'grabs', 'n'], ['Flaccid', 'flaccids', 'b', false, 'Grabs dropped within a second'], ['Drops', 'drops', 'b'], ['Hold', 'hold', 't'],
  ['Handoffs', 'handoffs', 'n', true, 'Your flag went to a teammate within a second'], ['Good', 'goodHandoffs', 'n', false, 'Handoffs that led to a cap (Neutral flag: a long carry)'],
  ['Tags', 'tags', 'n', true], ['Popped', 'pops', 'b'], ['Returns', 'returns', 'n'], ['Prevent', 'prevent', 't'],
  ['Blocks', 'blocks', 'n', true, 'Bodied an enemy chasing your carrier'], ['Support', 'support', 't', false, 'Holding a button for your carrier'], ['Kept', 'kept', 'n', false, 'Holding a flag at the end'],
  ['Power-ups', 'powerups', 'n', true], ['Played', 'play', 't'],
];
const at = (k: MatchCol) => MATCH_COLS.indexOf(k);
const clock = (ticks: number) => fmtDuration(ticks);
const when = (t: number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function Match({ id }: { id: string }) {
  const [m, setM] = useState<MatchDetail | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    setM(null);
    setErr('');
    api<MatchDetail>(`/match/${encodeURIComponent(id)}`).then(setM).catch((e) => setErr(e.message));
  }, [id]);
  useEffect(() => {
    if (m) document.title = `${m.map} ${m.red}–${m.blue} · TagBalls`;
  }, [m]);
  if (err)
    return (
      <div className="page narrow center-page">
        <div className="panel empty" style={{ width: '100%', maxWidth: 460 }}>
          <span className="empty-ico"><IconTrophy size={26} /></span>
          <h3>Game {id}</h3>
          <p>{err}</p>
          <Link to="/leaders" className="btn sm">Leaderboards</Link>
        </div>
      </div>
    );
  if (!m)
    return (
      <div className="page">
        <div className="skel" style={{ height: 130, marginBottom: 16 }} />
        <div className="skel" style={{ height: 240, marginBottom: 16 }} />
        <div className="skel" style={{ height: 320 }} />
      </div>
    );
  return <MatchView m={m} />;
}

function MatchView({ m }: { m: MatchDetail }) {
  const won = m.winner === TEAM_RED || m.winner === TEAM_BLUE ? (m.winner as Team) : null;
  return (
    <div className="page mt-page">
      <section className="panel mt-hero">
        <div>
          <span className="eyebrow">Match {m.id}</span>
          <h1>{m.mapId ? <Link to={`/stats/map/${encodeURIComponent(m.mapId)}`}>{m.map}</Link> : m.map}</h1>
          <div className="mt-meta">
            <span>{MODE_LABEL[m.mode as MapMode] ?? m.mode}</span>
            <span>{when(m.ended)}</span>
            <span>{clock(m.secs * TICK_RATE)}</span>
            {m.private && !m.ranked && <span className="pill gray">Custom</span>}
            {m.mapId && <Link to={`/map/${encodeURIComponent(m.mapId)}`}>Map page</Link>}
          </div>
        </div>
        <div className="mt-score">
          <div className="mt-score-n" aria-label={`Red ${m.red}, blue ${m.blue}`}><span className="red">{m.red}</span><span className="dash">–</span><span className="blue">{m.blue}</span></div>
          <span className={`mt-winner${won ? ` t${won}` : ''}`}>{won ? `${teamName(won)} wins` : 'Tie'}</span>
        </div>
      </section>
      {m.ranked && <RankedMatchBlock b={m.ranked} mine={m.rankedMine} players={m.players} />}
      <PlayerTable m={m} />
      <div className="mt-two">
        <ScoreChart m={m} />
        <Timeline m={m} />
      </div>
    </div>
  );
}

/* ---------- the stats table ---------- */

function PlayerTable({ m }: { m: MatchDetail }) {
  const [perMin, setPerMin] = useState(false);
  const teams = [TEAM_RED, TEAM_BLUE].map((t) => m.players.filter((p) => p.team === t).sort((a, b) => b.s[0] - a.s[0]));
  const all = teams.flat();
  const show = (p: MatchPlayer, k: MatchCol, kind: Kind) => {
    const v = p.s[at(k)] ?? 0;
    if (!perMin || kind === 'r' || k === 'play') return v;
    const mins = (p.s[at('play')] ?? 0) / 60;
    return mins > 0 ? v / mins : 0;
  };
  const fmt = (v: number, kind: Kind, k: MatchCol) => {
    if (kind === 't' && !(perMin && k !== 'play')) return clock(v * TICK_RATE);
    if (perMin && kind !== 'r' && k !== 'play') return kind === 't' ? `${v.toFixed(1)}s` : v.toFixed(2);
    return String(v);
  };
  const top = new Map<MatchCol, number>();
  for (const [, k, kind] of COLS) {
    if (kind === 'b' || k === 'play') continue;
    const best = Math.max(0, ...all.map((p) => show(p, k, kind)));
    if (best > 0) top.set(k, best);
  }
  /* columns nobody scored in stay out (support on maps without buttons, handoffs in a one-on-one) */
  const cols = COLS.filter(([, k, kind]) => kind === 'r' || ['captures', 'grabs', 'tags', 'pops', 'returns', 'hold', 'prevent', 'play'].includes(k) || all.some((p) => (p.s[at(k)] ?? 0) > 0));
  return (
    <section className="panel st-panel">
      <div className="st-head">
        <h2>Players</h2>
        <div className="seg" role="tablist" aria-label="Numbers">
          <button role="tab" aria-selected={!perMin} className={!perMin ? 'on' : ''} onClick={() => setPerMin(false)}>Totals</button>
          <button role="tab" aria-selected={perMin} className={perMin ? 'on' : ''} onClick={() => setPerMin(true)}>Per minute</button>
        </div>
      </div>
      <div className="st-scroll freeze">
        <table className="st-table">
          <thead>
            <tr>
              <th>Player</th>
              {cols.map(([h, k, , gap, tip]) => <th key={k} title={tip} className={[gap ? 'st-gap' : '', k === 'off' ? 'st-o' : k === 'def' ? 'st-d' : k === 'sup' ? 'st-s' : ''].filter(Boolean).join(' ') || undefined}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {teams.map((list, ti) => list.length > 0 && [
              ...list.map((p) => (
                <tr key={`${p.team}:${p.id}:${p.name}`}>
                  <td><Who p={p} named={capsAreCaps(m.mode)} /></td>
                  {cols.map(([, k, kind, gap]) => {
                    const v = show(p, k, kind);
                    const cls = [gap ? 'st-gap' : '', k === 'score' ? 'st-strong' : '', top.get(k) === v && v > 0 ? 'st-top' : ''].filter(Boolean).join(' ');
                    return <td key={k} className={cls || undefined}>{fmt(v, kind, k)}</td>;
                  })}
                </tr>
              )),
              <tr key={`total${ti}`} className="st-total">
                <td><span className={`st-name t${ti + 1}`}><b>{teamName((ti + 1) as Team)}</b></span></td>
                {cols.map(([, k, kind, gap]) => {
                  const sum = kind === 'r' || perMin ? null : list.reduce((a, p) => a + (p.s[at(k)] ?? 0), 0);
                  return <td key={k} className={gap ? 'st-gap' : undefined}>{sum === null || k === 'play' ? '' : fmt(sum, kind, k)}</td>;
                })}
              </tr>,
            ])}
          </tbody>
        </table>
      </div>
      <p className="muted small st-note">O, D and S: offense, defense and support for this game, 50 is average.</p>
    </section>
  );
}

/* `named`: a mode where caps are caps, so 2 to 6 of them get their name (game/capNames.ts) */
function Who({ p, named }: { p: MatchPlayer; named?: boolean }) {
  const caps = p.s[at('captures')] ?? 0;
  const name = named ? capName(caps) : '';
  return (
    <span className={`st-name t${p.team}`}>
      {p.user ? <Link to={`/u/${encodeURIComponent(p.user)}`}>{p.name}</Link> : <span>{p.name}</span>}
      {p.bot && <span className="st-bot">bot</span>}
      {name && <span className="st-capname" title={t('game.capNames.caps', { n: caps })}>{name}</span>}
    </span>
  );
}

/* ---------- score over time ---------- */

const W = 640, H = 210, PAD = { l: 30, r: 54, t: 14, b: 26 };

function ScoreChart({ m }: { m: MatchDetail }) {
  const total = Math.max(1, m.secs * TICK_RATE);
  const steps = useMemo(() => {
    const s: { t: number; red: number; blue: number }[] = [{ t: 0, red: 0, blue: 0 }];
    let red = 0, blue = 0;
    for (const [t, k, a, b] of m.events) {
      if (k !== EV.SCORE) continue;
      if (a === TEAM_RED) red += b;
      else blue += b;
      s.push({ t: Math.min(t, total), red, blue });
    }
    return s;
  }, [m, total]);
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  if (!m.events.length) {
    return (
      <section className="panel st-panel">
        <h2>Score</h2>
        <p className="muted small st-note">Games saved before November 11, 2026 have no timeline.</p>
      </section>
    );
  }
  const top = Math.max(1, m.red, m.blue, ...steps.map((s) => Math.max(s.red, s.blue)));
  const x = (t: number) => PAD.l + (t / total) * (W - PAD.l - PAD.r);
  const y = (v: number) => H - PAD.b - (v / top) * (H - PAD.t - PAD.b);
  const path = (team: 'red' | 'blue') => {
    let d = `M${x(0)},${y(0)}`;
    for (const s of steps.slice(1)) d += `H${x(s.t)}V${y(s[team])}`;
    return `${d}H${x(total)}`;
  };
  const ticks = Array.from({ length: Math.min(top, 6) + 1 }, (_, i) => Math.round((i * top) / Math.min(top, 6)));
  const mins = Math.floor(total / TICK_RATE / 60);
  const every = mins > 10 ? 5 : mins > 4 ? 2 : 1;
  const minuteMarks = Array.from({ length: Math.floor(mins / every) + 1 }, (_, i) => i * every * 60 * TICK_RATE);
  const scoreAt = (t: number) => [...steps].reverse().find((s) => s.t <= t) ?? steps[0];
  const hv = hover !== null ? scoreAt(hover) : null;
  const move = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const sx = ((clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(total, ((sx - PAD.l) / (W - PAD.l - PAD.r)) * total)));
  };
  const caps = steps.slice(1);
  const last = steps[steps.length - 1];
  return (
    <section className="panel st-panel">
      <div className="st-head">
        <h2>Score</h2>
        <div className="mt-legend"><span><i className="t1" />Red</span><span><i className="t2" />Blue</span></div>
      </div>
      <div
        className="mt-chart"
        ref={box}
        tabIndex={0}
        role="img"
        aria-label={`Score over time: ${caps.map((s) => `${clock(s.t)} ${s.red}–${s.blue}`).join(', ') || 'no scores'}`}
        onPointerMove={(e) => move(e.clientX)}
        onPointerLeave={() => setHover(null)}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
          e.preventDefault();
          const step = 10 * TICK_RATE * (e.key === 'ArrowRight' ? 1 : -1);
          setHover((h) => Math.max(0, Math.min(total, (h ?? 0) + step)));
        }}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
          {ticks.map((v) => (
            <g key={v}>
              <line className="grid" x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} />
              <text className="axis" x={PAD.l - 8} y={y(v) + 4} textAnchor="end">{v}</text>
            </g>
          ))}
          {minuteMarks.map((t) => <text key={t} className="axis" x={x(t)} y={H - 6} textAnchor="middle">{Math.round(t / TICK_RATE / 60)}m</text>)}
          <path className="line t1" d={path('red')} />
          <path className="line t2" d={path('blue')} />
          {caps.map((s, i) => {
            const prev = steps[i];
            const team = s.red !== prev.red ? 1 : 2;
            return <circle key={i} className={`dot t${team}`} cx={x(s.t)} cy={y(team === 1 ? s.red : s.blue)} r={4.5} />;
          })}
          <text className="end-label" x={x(total) + 8} y={y(last.red) + (last.red === last.blue ? -4 : 4)}>Red {last.red}</text>
          <text className="end-label" x={x(total) + 8} y={y(last.blue) + (last.red === last.blue ? 12 : 4)}>Blue {last.blue}</text>
          {hover !== null && <line className="hair" x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} />}
        </svg>
        {hv && hover !== null && (
          <div className="mt-tip" style={{ left: `${(x(hover) / W) * 100}%` }}>
            <div>{clock(hover)}</div>
            <div className="k"><i className="t1" /><b>{hv.red}</b> Red</div>
            <div className="k"><i className="t2" /><b>{hv.blue}</b> Blue</div>
          </div>
        )}
      </div>
    </section>
  );
}

/* ---------- the timeline ---------- */

const FILTERS = [['all', 'All'], ['caps', 'Caps'], ['flags', 'Flags'], ['pops', 'Pops']] as const;
type Filter = (typeof FILTERS)[number][0];
const inFilter = (k: number, f: Filter) => k !== EV.SCORE && (f === 'all' || (f === 'caps' ? k === EV.CAP : f === 'pops' ? k === EV.POP || k === EV.RET || k === EV.DROP : k !== EV.POP));

function Timeline({ m }: { m: MatchDetail }) {
  const [f, setF] = useState<Filter>('flags');
  const byId = new Map(m.players.map((p) => [p.id, p]));
  const person = (id: number): { name: string; team: number } | null => {
    const p = byId.get(id);
    if (p) return p;
    const g = m.gone?.[id];
    return g ? { name: g[0], team: g[1] } : null;
  };
  const name = (id: number) => {
    const p = person(id);
    return <span className={`who t${p?.team ?? 0}`}>{p?.name ?? 'Someone'}</span>;
  };
  /* the score after each cap */
  const scoreAfter = new Map<MatchEvent, string>();
  let red = 0, blue = 0, lastCap: MatchEvent | null = null;
  for (const e of m.events) {
    if (e[1] === EV.CAP) lastCap = e;
    if (e[1] !== EV.SCORE) continue;
    if (e[2] === TEAM_RED) red += e[3];
    else blue += e[3];
    if (lastCap && lastCap[0] === e[0]) scoreAfter.set(lastCap, `${red}–${blue}`);
  }
  const list = m.events.filter((e) => inFilter(e[1], f));
  /* a long game's timeline, a page at a time (?tpage=); a new filter: page 1 */
  const top = useRef<HTMLElement>(null);
  const paged = usePaged(list, PER.rows, { param: 'tpage', reset: f, anchor: top });
  const line = (e: MatchEvent) => {
    const [, k, a, b] = e;
    switch (k) {
      case EV.GRAB: return <>{name(a)} grabbed</>;
      case EV.CAP: return <>{name(a)} capped<span className="score">{scoreAfter.get(e) ?? ''}</span></>;
      case EV.DROP: return b >= 0 ? <>{name(b)} popped carrier {name(a)}</> : <>{name(a)} dropped the flag</>;
      case EV.RET: return <>{name(a)} returned {name(b)}</>;
      case EV.POP: return a >= 0 ? <>{name(a)} popped {name(b)}</> : <>{name(b)} popped</>;
      case EV.HAND: return <>{name(a)} handed off to {name(b)}</>;
      default: return null;
    }
  };
  const actor = (e: MatchEvent) => (e[1] === EV.POP && e[2] < 0 ? e[3] : e[1] === EV.DROP && e[3] >= 0 ? e[3] : e[2]);
  return (
    <section className="panel st-panel" ref={top}>
      <div className="st-head">
        <h2>Timeline</h2>
        <div className="seg" role="tablist" aria-label="Show">
          {FILTERS.map(([k, label]) => <button key={k} role="tab" aria-selected={f === k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>{label}</button>)}
        </div>
      </div>
      {!m.events.length ? (
        <p className="muted small">Games saved before November 11, 2026 have no timeline.</p>
      ) : !list.length ? (
        <p className="muted small">Nothing here.</p>
      ) : (
        <ol className="mt-feed">
          {paged.shown.map((e, i) => (
            <li key={paged.info.from + i} className={e[1] === EV.CAP ? 'cap' : undefined}>
              <span className="t">{clock(e[0])}</span>
              <i className={`ico t${person(actor(e))?.team ?? 0}${e[1] === EV.CAP ? ' sq' : ''}`} />
              <span>{line(e)}</span>
            </li>
          ))}
        </ol>
      )}
      <Pager info={paged.info} onPage={paged.setPage} label="Timeline pages" className="tight" testId="timeline-pager" />
    </section>
  );
}
