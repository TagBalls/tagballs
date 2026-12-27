/* Race on the game page: your lap, the clock on it, your best lap and place, the map record; and the results. */
import { useEffect, useReducer, type ReactNode } from 'react';
import { RACE_STYLE_NAMES, raceClock, type ModeResult } from '../../../shared/modes';
import { raceOrder } from '../../../shared/race';
import { TEAM_SPEC, TICK_RATE } from '../../../shared/constants';
import type { GameClient } from '../client';
import { teamColor } from '../render';
import { RaceClient } from './race';
import './race.css';

export const RACE_TIPS: readonly string[] = ['Cross every checkpoint in order, then the finish line.', 'The yellow line is your next checkpoint.', 'Beat the ghost: it’s your best lap.', 'Boosts on the straights. Hit them square.'];

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

export function RaceHud({ client }: { client: GameClient }) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const st = client.state.mode;
  const live = st?.k === 'race' && !!st.go && client.state.phase !== 'ended';
  useEffect(() => {
    if (!live) return;
    const id = setInterval(tick, 100);
    return () => clearInterval(id);
  }, [live]);
  if (st?.k !== 'race') return null;
  const rc = client.modeC instanceof RaceClient ? client.modeC : null;
  const trial = st.style === 2;
  const rec = rc?.board?.[trial ? 'lap' : st.laps === 3 && st.style === 0 ? 'race' : 'lap']?.[0];
  const recText = rec ? `Record ${raceClock(rec.ticks)} · ${rec.name}` : null;
  const box = (main: ReactNode, sub: ReactNode[], cls = '') => (
    <div className={`mode-status race${cls}`} data-testid="mode-status">
      <div className="race-main">{main}</div>
      {sub.some(Boolean) && <div className="race-sub">{sub.filter(Boolean).map((x, k) => <span key={k}>{x}</span>)}</div>}
    </div>
  );
  if (!st.go || client.state.phase === 'warmup' || client.state.phase === 'countdown') {
    return box(<b className="race-lap">{trial ? 'Time trial' : `${st.laps} ${st.laps === 1 ? 'lap' : 'laps'}`}{!trial && st.style ? ` · ${RACE_STYLE_NAMES[st.style]}` : ''}</b>, [recText]);
  }
  const me = client.me;
  const r = st.runs.find((x) => x.id === client.you);
  const order = raceOrder(st.runs, rc?.lines ?? [], trial);
  if (!r || !me || me.team === TEAM_SPEC) {
    const p = order[0] ? client.players.get(order[0].id) : undefined;
    return box(p ? <span className="race-lap">Leading <b style={{ color: teamColor(p.team) }}>{p.name}</b></span> : <span className="race-lap">Race</span>, [recText]);
  }
  const now = client.serverTickNow(performance.now());
  const place = order.findIndex((x) => x.id === r.id) + 1;
  if (r.done) {
    return box(
      <>
        <span className="race-place">{ordinal(r.place ?? place)}</span>
        <span className="race-lap">Finished</span>
        <b className="race-time">{raceClock(r.done - st.go)}</b>
      </>,
      [r.best !== undefined ? `Best lap ${raceClock(r.best)}` : null, recText],
      ' done',
    );
  }
  const graceLeft = st.endsAt ? Math.max(0, Math.ceil((st.endsAt - now) / TICK_RATE)) : 0;
  return box(
    <>
      <span className="race-place">{trial ? `#${place}` : ordinal(place)}</span>
      <span className="race-lap">{trial ? `Lap ${r.lap}` : `Lap ${Math.min(r.lap, st.laps)}/${st.laps}`}</span>
      <b className="race-time">{raceClock(Math.max(0, now - r.at))}</b>
    </>,
    [r.best !== undefined ? `Best ${raceClock(r.best)}` : null, graceLeft ? <b className="race-grace">{graceLeft} s left</b> : null, recText],
  );
}

export function RaceEnd({ client, r }: { client: GameClient; r: Extract<ModeResult, { k: 'race' }> }) {
  const rc = client.modeC instanceof RaceClient ? client.modeC : null;
  const before = rc?.before;
  const trial = r.style === 2;
  const raceRec = r.style === 0 && r.laps === 3;
  const player = (id: number) => client.end?.players.find((p) => p.id === id) ?? client.players.get(id);
  /* marks against the records from before this game: a map record, or your own best */
  const bestLapBefore = before?.lap[0]?.ticks ?? Infinity;
  const bestRaceBefore = before?.race[0]?.ticks ?? Infinity;
  const fastestLap = Math.min(...r.rows.map((x) => x.best ?? Infinity));
  const fastestRace = Math.min(...r.rows.map((x) => x.time ?? Infinity));
  return (
    <div className="mode-end race-end">
      <table className="race-table">
        <thead>
          <tr><th>{trial ? '#' : 'Place'}</th><th>Player</th>{!trial && <th>Time</th>}<th>Best lap</th><th>Laps</th></tr>
        </thead>
        <tbody>
          {r.rows.map((row, i) => {
            const p = player(row.id);
            const mine = row.id === client.you;
            const lapRec = r.recOk && row.userId && row.best !== undefined && row.best === fastestLap && row.best < bestLapBefore;
            const timeRec = r.recOk && raceRec && row.userId && row.time !== undefined && row.time === fastestRace && row.time < bestRaceBefore;
            const lapPb = mine && !!before && !!row.userId && r.recOk && row.best !== undefined && !lapRec && row.best < (before?.mine?.lap ?? Infinity);
            const timePb = mine && !!before && !!row.userId && r.recOk && raceRec && row.time !== undefined && !timeRec && row.time < (before?.mine?.race ?? Infinity);
            return (
              <tr key={row.id} className={mine ? 'you' : ''}>
                <td className="race-pos">{trial ? i + 1 : row.place ? ordinal(row.place) : 'DNF'}</td>
                <td><span className={`t${p?.team ?? 0}`}>{p?.bot ? '🤖 ' : ''}{p?.name ?? 'Someone'}</span></td>
                {!trial && <td className="race-num">{row.time !== undefined ? raceClock(row.time) : '·'}{timeRec ? <i className="race-mark rec">Record</i> : timePb ? <i className="race-mark pb">PB</i> : null}</td>}
                <td className="race-num">{row.best !== undefined ? raceClock(row.best) : '·'}{lapRec ? <i className="race-mark rec">Record</i> : lapPb ? <i className="race-mark pb">PB</i> : null}</td>
                <td className="race-num">{row.laps}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!r.recOk && <p className="muted small">Times don’t count for records with these settings.</p>}
    </div>
  );
}
