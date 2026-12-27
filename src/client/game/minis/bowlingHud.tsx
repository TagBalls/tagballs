/* Bowling's score sheet on the game page (server/minis/groupD.ts Bowling): a row per bowler in lane order, a column per frame (BOWL.frames)
   with their marks (X, /, -) and running totals, the total, the frame being bowled lit, and your roll's clock. Read from
   MiniState.data (BowlData) each frame, so the clock runs down smoothly. */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { TICK_RATE } from '../../../shared/constants';
import { BOWL, bowlBoardShown, bowlNext, bowlSheet, type BowlData } from '../../../shared/minis/groupD';
import type { GameClient } from '../client';
import { teamColor } from '../render';

const dataOf = (c: GameClient) => {
  const m = c.state.mode;
  return m?.k === 'mini' && m.id === 'bowling' ? (m.data as BowlData | undefined) : undefined;
};

/* a frame's ball boxes: two (a strike sits in the right one, as on a real sheet), three in the tenth */
const slots = (m: string[] | undefined, last: boolean): string[] => {
  const v = m ?? [];
  if (last) return [v[0] ?? '', v[1] ?? '', v[2] ?? ''];
  return v[0] === 'X' ? ['', 'X'] : [v[0] ?? '', v[1] ?? ''];
};

export function BowlingHud({ client, party }: { client: GameClient; party?: { round: number; rounds: number } }) {
  const [, bump] = useState(0);
  const seen = useRef<unknown>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const shownRef = useRef(true);
  useEffect(() => {
    let raf = 0;
    const frame = () => {
      const d = dataOf(client);
      const shown = bowlBoardShown(client.state.phase);
      if (d !== seen.current || shown !== shownRef.current) {
        seen.current = d;
        shownRef.current = shown;
        bump((n) => n + 1);
      }
      /* your roll's clock, in whole seconds */
      const el = clock.current;
      if (el && d) {
        const l = d.lanes.find((x) => x.ids[x.up] === client.you);
        const left = l && l.ph === 'aim' ? Math.max(0, (l.end - client.serverTickNow(performance.now())) / TICK_RATE) : -1;
        el.textContent = left >= 0 ? `${Math.ceil(left)}` : '';
        el.classList.toggle('low', left >= 0 && left < (BOWL.roll / TICK_RATE) * 0.3);
        el.parentElement?.classList.toggle('on', left >= 0);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [client]);
  const d = dataOf(client);
  /* (gone at the end: the end screen has the places) */
  if (!d || !bowlBoardShown(client.state.phase)) return null;
  const rows = d.lanes.flatMap((l) => l.ids.map((id) => ({ id, lane: l.k, up: l.ids[l.up] === id && l.ph !== 'done' })));
  const mine = rows.find((r) => r.id === client.you);
  const myNext = mine ? bowlNext(d.rolls[client.you] ?? []) : null;
  return createPortal(
    <div className="bowl-board" data-testid="bowl-board">
      <div className="bowl-head">
        <b>Bowling</b>
        {party && <span className="party-chip">Round {party.round} of {party.rounds}</span>}
        {myNext && <span className="bowl-where">{myNext.done ? 'Done' : `Frame ${myNext.frame + 1} · Ball ${myNext.ball + 1}`}</span>}
        <span className="bowl-clock">Roll in <span ref={clock} /> s</span>
      </div>
      <table className="bowl-sheet">
        <thead>
          <tr>
            <th className="bowl-name">Lane</th>
            {Array.from({ length: BOWL.frames }, (_, i) => <th key={i}>{i + 1}</th>)}
            <th className="bowl-tot">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const rolls = d.rolls[r.id] ?? [];
            const sh = bowlSheet(rolls), nx = bowlNext(rolls);
            const p = client.players.get(r.id);
            return (
              <tr key={r.id} className={`${r.id === client.you ? 'me' : ''} ${r.up ? 'up' : ''}`}>
                <td className="bowl-name">
                  <i style={{ background: teamColor(p?.team ?? 1) }} />
                  <span className="bowl-lane">{r.lane + 1}</span>
                  <span className="bowl-who">{p?.name ?? '?'}</span>
                </td>
                {Array.from({ length: BOWL.frames }, (_, f) => (
                  <td key={f} className={`bowl-f${!nx.done && nx.frame === f && r.up ? ' now' : ''}${f === BOWL.frames - 1 ? ' last' : ''}`}>
                    <div className="bowl-marks">
                      {slots(sh.marks[f], f === BOWL.frames - 1).map((m, j) => <span key={j} className={m === 'X' ? 'x' : m === '/' ? 'sp' : ''}>{m}</span>)}
                    </div>
                    <div className="bowl-run">{sh.run[f] ?? ''}</div>
                  </td>
                ))}
                <td className="bowl-tot">{sh.total}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>,
    document.body,
  );
}
