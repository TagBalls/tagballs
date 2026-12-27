import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { OnlineData } from '../../shared/social';
import { BUILTIN_BY_ID } from '../../shared/maps';
import { lineLabel } from '../../shared/maps/queues';
import { MODE_LABEL } from '../../shared/map';
import { miniOf } from '../../shared/minis';
import { REGION_LABEL } from '../lib/settings';
import { addPulseNeed, pulseAt, usePulse } from '../lib/pulse';
import { shownGames } from '../lib/shownGames';
import { useFriends } from '../lib/social';
import { isTouch } from '../lib/device';
import { Link } from './bits';
import { PresenceLine } from './social';
import { IconEye } from './icons';
import './yourNet.css';

export type LiveKind = 'people' | 'friends' | 'games';

/* a public room as the Games list has it (pages/Games.tsx Row; only what's shown here) */
interface Room {
  id: string;
  name: string;
  custom: boolean;
  code: string | null;
  region: string;
  map: string;
  mapId: string;
  mode: string;
  phase: string;
  humans: number;
  teamSize: number;
  queue?: string;
  modeNow?: string;
  specFull?: boolean;
}
/* (the same names as the Games list's modeOf) */
const modeOf = (r: Room) => miniOf(BUILTIN_BY_ID[r.mapId])?.name ?? (r.queue === 'gravity' ? 'Gravity games' : r.mode === 'ctf' || r.mode === 'nf' ? lineLabel('ctf') : MODE_LABEL[r.mode as keyof typeof MODE_LABEL] ?? lineLabel('ctf'));
const joinUrl = (r: Room) => (r.custom && r.code ? `/g/${r.code}` : `/play?room=${r.id}`);
const watchUrl = (r: Room) => (r.custom && r.code ? `/g/${r.code}?watch=1` : `/watch?room=${r.id}`);
const region = (k: string) => REGION_LABEL[k] ?? k;
const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const MAX_ROWS = 6;

/* counts by a key, biggest first: "Capture the flag 5 · Eggball 2" */
function tally(rooms: Room[], key: (r: Room) => string) {
  const m = new Map<string, number>();
  for (const r of rooms) m.set(key(r), (m.get(key(r)) ?? 0) + r.humans);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

/* the Games list's rooms: the page's copy, or asked for once while this card is open */
function useRooms(): Room[] | undefined {
  const rooms = usePulse<Room[]>('rooms');
  const have = !!rooms;
  useEffect(() => {
    if (have) return;
    const drop = addPulseNeed({ lists: ['rooms'] });
    return drop;
  }, [have]);
  /* (as the Games list shows them: someone in them, the game you just left gone, lib/shownGames.ts) */
  return rooms ? shownGames(rooms, pulseAt('rooms')) : undefined;
}

export function LivePop({ kind, d, anchor, signedIn, onEnter, onLeave }: { kind: LiveKind; d: OnlineData; anchor: HTMLElement; signedIn: boolean; onEnter: () => void; onLeave: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  /* under the part, kept on screen */
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const w = box.current?.offsetWidth ?? 280;
    setAt({ left: Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8)), top: r.bottom + 6 });
  }, [anchor, kind]);
  return createPortal(
    <div ref={box} id={`live-pop-${kind}`} className="live-pop" role="tooltip" data-testid={`live-pop-${kind}`} style={at ? { left: at.left, top: at.top } : { visibility: 'hidden', left: 0, top: 0 }} onPointerEnter={onEnter} onPointerLeave={onLeave}>
      {kind === 'people' ? <People d={d} /> : kind === 'friends' ? <Friends signedIn={signedIn} /> : <Games />}
    </div>,
    document.body,
  );
}

function People({ d }: { d: OnlineData }) {
  const rooms = useRooms();
  const playing = rooms?.reduce((n, r) => n + r.humans, 0) ?? 0;
  return (
    <>
      <div className="live-pop-h"><b>{plural(d.online, 'person', 'people')} online</b></div>
      {d.registered !== undefined && <div className="live-pop-sub">{plural(d.registered, 'signed in', 'signed in')} · {plural(d.guests, 'guest', 'guests')}</div>}
      { }
      <AdminNet />
      {!rooms ? (
        <div className="live-pop-sub muted">…</div>
      ) : playing === 0 ? (
        <div className="live-pop-sub muted">Nobody playing right now</div>
      ) : (
        <>
          <div className="live-pop-sub">{plural(playing, 'playing', 'playing')} in {plural(rooms.length, 'game', 'games')}</div>
          <dl className="live-pop-dl" data-testid="live-pop-modes">
            {tally(rooms, modeOf).map(([k, n]) => <div key={k}><dt>{k}</dt><dd>{n}</dd></div>)}
          </dl>
          <dl className="live-pop-dl" data-testid="live-pop-regions">
            {tally(rooms, (r) => region(r.region)).map(([k, n]) => <div key={k}><dt>{k}</dt><dd>{n}</dd></div>)}
          </dl>
        </>
      )}
    </>
  );
}

function AdminNet() {
  const admin = undefined;
  const [n, setN] = useState<{ mine: number; others: number } | null>(null);
  useEffect(() => {
    return;
  }, [undefined]);
  return null;
}

function Friends({ signedIn }: { signedIn: boolean }) {
  const f = useFriends();
  const on = (f?.friends ?? []).filter((x) => x.presence.state !== 'offline');
  if (!signedIn) return <div className="live-pop-sub muted">Sign in to see your friends</div>;
  if (!f) return <div className="live-pop-sub muted">…</div>;
  return (
    <>
      <div className="live-pop-h"><b>{on.length ? `${plural(on.length, 'friend', 'friends')} online` : 'No friends online'}</b></div>
      {on.slice(0, MAX_ROWS).map((x) => (
        <div key={x.name} className="live-pop-row live-pop-friend" data-testid="live-pop-friend">
          <span className="live-pop-name">{x.displayName || x.name}</span>
          <PresenceLine p={x.presence} />
        </div>
      ))}
      {on.length > MAX_ROWS && <div className="live-pop-sub muted">and {on.length - MAX_ROWS} more</div>}
    </>
  );
}

function Games() {
  const rooms = useRooms();
  const [touch] = useState(isTouch);
  if (!rooms) return <div className="live-pop-sub muted">…</div>;
  if (!rooms.length) return <div className="live-pop-sub muted">No games right now</div>;
  const list = [...rooms].sort((a, b) => b.humans - a.humans);
  return (
    <>
      <div className="live-pop-h"><b>{plural(rooms.length, 'game', 'games')} going</b></div>
      {list.slice(0, MAX_ROWS).map((r) => (
        <div key={r.id} className="live-pop-row live-pop-game" data-testid="live-pop-game">
          <Link to={touch ? watchUrl(r) : joinUrl(r)} className="live-pop-go" aria-label={`${touch ? 'Spectate' : 'Join'} ${modeOf(r)} on ${r.map}`}>
            <span className="live-pop-name">{r.modeNow && r.modeNow !== r.mode ? modeOf({ ...r, mode: r.modeNow }) : modeOf(r)} <span className="muted">· {r.map}</span></span>
            <span className="live-pop-meta">{r.humans} of {r.teamSize * 2} · {region(r.region)}</span>
          </Link>
          {!touch && !r.specFull && <Link to={watchUrl(r)} className="live-pop-watch" aria-label={`Spectate ${modeOf(r)} on ${r.map}`} title="Spectate"><IconEye size={14} /></Link>}
        </div>
      ))}
      {rooms.length > MAX_ROWS && <div className="live-pop-sub muted">and {rooms.length - MAX_ROWS} more</div>}
    </>
  );
}
