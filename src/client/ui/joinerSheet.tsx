import { FULL_NOTE, RUNS_SHORT } from '../../shared/roomRuns';
import { DEDICATED_CITY } from '../../shared/status';
import { useEffect, useRef } from 'react';
import { REGION_LABEL, setSettings, useSettings } from '../lib/settings';
import { usePulse, usePulseNeed } from '../lib/pulse';
import { allCount, countTitle, countWords, emptyHint, lookingFor, regionCount, regionOrder } from '../lib/regionCounts';
import { useWaitLine } from '../lib/waitLine';
import type { WaitView } from '../../shared/waiting';
import { LOOK_GAME_LABEL, gameOfMode, joinerPatch, joinerSet, lookGameOf, tickRegion, useHostsWake, type PublicRoom } from '../lib/joiner';
import { startingWords } from './serverRows';
import { WAIT_LABEL_OF, waitOrderOf, waitOrderPatch } from '../lib/waitPlan';
import type { ReactNode } from 'react';
import { hostLine } from '../../shared/hostsView';
import { Link } from './bits';
import { RegionNote } from './regionNote';
import './joinerSheet.css';
import { homeName, useNear } from '../lib/nearRegion';
import { JoinerRegions } from './joinerPanel';

/* `top`: lines above the regions (the joiner's widget: who's looking, Stop looking, this wait's "... instead") */
/* (j2: the Casual joiner's panel, JOINER2_LIVE: its region rows, ui/joinerPanel.tsx; no While you wait) */
export function JoinerSheet({ pings, near: nearIn, at, onClose, testid = 'joiner', note, top, lead, j2 }: { pings: Record<string, number> | null; near?: string | null; at: { left?: number; right?: number; top?: number; bottom?: number; maxHeight?: number }; onClose: () => void; testid?: string; top?: ReactNode; lead?: ReactNode; note?: string; j2?: boolean }) {
  const s = useSettings();
  /* your own region, named in My region only (and All regions' line): from the opener, or asked here (every opener:
     Home's chip, a game's corner, the joiner's panel) */
  const nearSt = useNear();
  const near = nearIn ?? nearSt.region;
  const nearDone = nearIn !== undefined && nearIn !== null ? true : nearSt.done;
  const wait = waitOrderOf(s);
  /* (the rooms and the line's counts, every 5 s while it's open and the tab is seen: lib/pulse.ts) */
  usePulseNeed({ lists: ['rooms', 'wait'], every: 5_000 });
  const rooms = usePulse<PublicRoom[]>('rooms');
  /* (the counts of the game looked for: the look's own, else the one the circle would look for, lib/joiner.ts) */
  const w = useWaitLine();
  const game = w.want && w.look ? gameOfMode(w.mode) : lookGameOf(s);
  const looking = lookingFor(usePulse<WaitView>('wait')?.looking, game);
  const set = joinerSet(s);
  const home = !set.length && !!s.regionHome;
  const auto = !set.length && !home;
  /* each box region's capacity (shared/hostsView.ts): "6 of 8 games", "at capacity", "down" */
  const { hosts, wake } = useHostsWake();
  const boxOf = (r: string) => hosts.find((h) => h.region === r);
  const wakeOf = (r: string) => (boxOf(r) ? undefined : wake.find((x) => x.region === r && x.starting));
  const anyFull = hosts.some((h) => h.up && hostLine(h) === 'at capacity');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  const tick = (r: string) => setSettings(joinerPatch(tickRegion(set, r)));
  /* looking and playing by region (lib/regionCounts.ts); your region first, then the most people */
  const count = (r: string) => regionCount(r, rooms, looking);
  const all = allCount(rooms, looking);
  /* (the order is set once the numbers are in and then kept while the sheet is open: rows never move under a click) */
  const kept = useRef<string[] | null>(null);
  const order = kept.current ?? regionOrder(Object.keys(REGION_LABEL), near, count);
  if (!kept.current && rooms && looking && (near || nearDone)) kept.current = order;
  const hint = emptyHint({ homeOnly: home, near, regions: order, countOf: count, label: (r) => REGION_LABEL[r] ?? r });
  return (
    <div className="joiner" role="dialog" aria-label={j2 ? 'Joiner' : 'Joiner settings'} data-testid={testid} data-j2={j2 ? '' : undefined} ref={box} tabIndex={-1} style={at} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onClose(); }} onKeyUp={(e) => e.stopPropagation()}>
      {/* (above everything: the game's connection, from a game's corner, ui/netServer.tsx) */}
      {lead}
      <div className="joiner-head">
        <b>{j2 ? 'Joiner' : 'Joiner settings'}</b>
        <button type="button" className="btn sm" data-testid={`${testid}-done`} onClick={onClose}>Done</button>
      </div>
      {/* (from a game's corner, ui/netServer.tsx: the game you're in stays put) */}
      {note && <p className="joiner-muted joiner-note" data-testid={`${testid}-note`}>{note}</p>}
      {top}
      {j2 ? <JoinerRegions testid={testid} pings={pings} /> : <>
      <section className="joiner-sec" aria-label="Regions">
        {/* (the counts say which game: "3 looking" is for the game named here) */}
        <h4 className="joiner-h-counts">Regions<span data-testid={`${testid}-counts-for`}>Looking for {LOOK_GAME_LABEL[game]} · playing</span></h4>
        <label className="joiner-row">
          <input type="checkbox" checked={auto} data-region="auto" onChange={() => setSettings(joinerPatch([]))} />
          { }
          <span className="joiner-name" data-testid={`${testid}-all`}>All regions<span className="joiner-where">{near && REGION_LABEL[near] ? `Your region first: ${REGION_LABEL[near]}` : 'Your region first'}</span></span>
          <span className="joiner-count" data-testid={`${testid}-count-all`} title={countTitle(all, LOOK_GAME_LABEL[game]) || undefined}>{countWords(all)}</span>
          {pings && Object.keys(pings).length > 0 && <span className="joiner-ms">{Math.min(...Object.values(pings))} ms</span>}
        </label>
        <label className="joiner-row">
          <input type="checkbox" checked={home} data-region="home" onChange={() => setSettings(joinerPatch([], !home))} />
          {/* (your own region by name once the Worker says which, /api/near: lib/nearRegion.ts; "(finding…)" until then;
              with our own server there, its city under it, as the region rows below show it) */}
          <span className="joiner-name" data-testid={`${testid}-home-name`}>{homeName(near, nearDone)}{near && (boxOf(near) || wakeOf(near)) && DEDICATED_CITY[near] && <span className="joiner-where" data-testid={`${testid}-home-where`}>{[DEDICATED_CITY[near], RUNS_SHORT.dedicated].join(' · ')}</span>}</span>
        </label>
        {/* (My region only and nobody there, people elsewhere: say so once, with the way out) */}
        {hint && (
          <p className="joiner-muted joiner-hint" data-testid={`${testid}-empty-hint`}>
            {hint.text}{' '}
            <button type="button" className="link" data-testid={`${testid}-use-all`} onClick={() => setSettings(joinerPatch([]))}>Use all regions</button>
          </p>
        )}
        {order.map((r) => {
          const name = REGION_LABEL[r];
          const c = count(r);
          return (
            <label key={r} className="joiner-row">
              <input type="checkbox" checked={set.includes(r)} data-region={r} onChange={() => tick(r)} />
              {/* (a region with our own servers: "US West", then quietly under it "Los Angeles · Dedicated", the server's
                 city, shared/status.ts DEDICATED_CITY, and where it runs in the short words, shared/roomRuns.ts
                 RUNS_SHORT: "Dedicated server" here pushes the ping out of the sheet) */}
              <span className="joiner-name" data-testid={`${testid}-name-${r}`}>{name}{(boxOf(r) || wakeOf(r)) && <span className="joiner-where" data-testid={`${testid}-where-${r}`}>{[DEDICATED_CITY[r], RUNS_SHORT.dedicated].filter(Boolean).join(' · ')}</span>}</span>
              <span className="joiner-count" data-testid={`${testid}-count-${r}`} title={countTitle(c, LOOK_GAME_LABEL[game]) || undefined}>{countWords(c)}{boxOf(r) && <span className={`joiner-box${boxOf(r)!.up ? '' : ' down'}`} data-testid={`${testid}-box-${r}`}> {hostLine(boxOf(r)!)}</span>}{wakeOf(r) && <span className="joiner-box starting" data-testid={`${testid}-starting-${r}`}> {startingWords(wakeOf(r)!)}</span>}</span>
              {pings?.[r] !== undefined && <span className="joiner-ms">{pings[r]} ms</span>}
            </label>
          );
        })}
        {anyFull && <p className="joiner-muted" data-testid={`${testid}-full`}>{FULL_NOTE}</p>}
        {/* a ticked region without our own servers (ui/regionNote.tsx) */}
        {set.map((r) => <RegionNote key={r} region={r} testid={`${testid}-note-${r}`} />)}
      </section>
      {/* While you wait: an order tried top to bottom, the first that works now (lib/waitPlan.ts); each one switches off,
          one always stays on */}
      <section className="joiner-sec" aria-label="While you wait">
        <h4>While you wait</h4>
        <ol className="joiner-order" data-testid={`${testid}-order`}>
          {wait.order.map((p, i) => {
            const on = !wait.off.includes(p);
            const last = on && wait.order.filter((x) => !wait.off.includes(x)).length === 1;
            const move = (d: -1 | 1) => {
              const next = [...wait.order];
              [next[i], next[i + d]] = [next[i + d], next[i]];
              setSettings(waitOrderPatch(next, wait.off));
            };
            return (
              <li key={p} className={`joiner-row joiner-step${on ? '' : ' off'}`} data-wait-row={p}>
                <input type="checkbox" checked={on} disabled={last} data-wait={p} aria-label={`${WAIT_LABEL_OF[p]}${on ? ', on' : ', off'}`} title={last ? 'One stays on' : undefined} onChange={() => setSettings(waitOrderPatch(wait.order, on ? [...wait.off, p] : wait.off.filter((x) => x !== p)))} />
                <span className="joiner-name"><span className="joiner-n">{i + 1}</span>{WAIT_LABEL_OF[p]}</span>
                <span className="joiner-moves">
                  <button type="button" className="joiner-move" disabled={i === 0} aria-label={`Move ${WAIT_LABEL_OF[p]} up`} data-testid={`${testid}-up-${p}`} onClick={() => move(-1)}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 15l6-6 6 6" /></svg>
                  </button>
                  <button type="button" className="joiner-move" disabled={i === wait.order.length - 1} aria-label={`Move ${WAIT_LABEL_OF[p]} down`} data-testid={`${testid}-down-${p}`} onClick={() => move(1)}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
      </section>
      </>}
      <div className="joiner-links">
        <Link to="/games" className="joiner-about" data-testid={`${testid}-games`}>All games</Link>
        <Link to="/learn" className="joiner-about" data-testid={`${testid}-about`}>About regions</Link>
      </div>
    </div>
  );
}
