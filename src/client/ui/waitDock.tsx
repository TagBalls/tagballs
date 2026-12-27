/* The waiting room wherever you are (lib/waitLine.ts has the state):
 - NavWait: a pill in the top bar while you're in line ("In line · CTF 3/4"), going to /wait, with Leave line on hover.
 - WaitDock: the game-ready pop-up (counts down and takes you in; from a game or the editor it waits for Join) and the
   one-short heads-up. Mounted once in App.tsx, on every page, games included. */
import { useEffect, useState } from 'react';
import { navigate, rankedLeaveAsk, useLocation } from '../lib/router';
import { busyPath, holdReady, useWaitLine } from '../lib/waitLine';
import './waitDock.css';
import { useStartedBanner } from '../lib/gameRemind';

export function NavWait({ path }: { path: string }) {
  const w = useWaitLine();
  /* (off: shared/waitRoomLive.ts; the joiner's look shows in its own corner widget, ui/lookDock.tsx) */
  return null;
}

export function WaitDock() {
  const path = useLocation();
  const w = useWaitLine();
  /* (a look's game: the corner widget, ui/lookDock.tsx) */
  const r = w.ready?.look ? null : w.ready;
  const [, tick] = useState(0);
  /* went into a game or the editor while it counted down: wait for Join instead */
  useEffect(() => {
    if (busyPath(path)) holdReady();
  }, [path]);
  useEffect(() => {
    if (!r?.at) return;
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, [r?.at]);
  const game = busyPath(path);
  const left = r?.at ? Math.max(0, Math.ceil((r.at - Date.now()) / 1000)) : 0;
  return (
    <>
      {/* (the waiting room's pop-ups only while it's on, shared/waitRoomLive.ts; the ranked seat's Rejoin always) */}
      
      <RejoinBanner path={path} />
      <GameStartedBanner />
      
    </>
  );
}

/* "Your game started": the joiner moved you into your game while this tab was away (lib/gameRemind.ts); on your
   return, across the top for a few seconds, with a close button */
function GameStartedBanner() {
  const [on, close] = useStartedBanner();
  if (!on) return null;
  return (
    <div className="wd-started" role="status" data-testid="game-started">
      <span>Your game started</span>
      <button type="button" className="wd-started-x" aria-label="Close" onClick={close}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
    </div>
  );
}

/* ---------- "Rejoin your ranked game" (shared/rated.ts seat holds) ----------
   While you play a ranked game that counts, the game page keeps {room, until} here (every 2 s, and when you answer
   Leave), in localStorage so every tab sees it. A closed tab, a crash or another page then offers the seat back for
   as long as the server holds it; opening the game is all it takes (the server knows your account). */
const SEAT_KEY = 'tb:rankedSeat';
interface HeldSeat { room: string; until: number; duel?: boolean; line?: boolean }
/* a held seat's room when that game is a Ranked line game (Add ping: game/joinUrl.ts joinGameKind) */
export const heldLineRoom = (): string | null => {
  const v = readSeat();
  return v?.line ? v.room : null;
};
function readSeat(): HeldSeat | null {
  try {
    const v = JSON.parse(localStorage.getItem(SEAT_KEY) ?? 'null') as HeldSeat | null;
    return v && typeof v.room === 'string' && /^[a-z0-9_-]{1,80}$/i.test(v.room) && v.until > Date.now() ? v : null;
  } catch {
    return null;
  }
}
const seatSubs = new Set<() => void>();
/* the game this tab is in now (Play.tsx): no prompt for the game you're playing */
let playingRoom: string | null = null;
export function setPlayingRoom(id: string | null) {
  playingRoom = id;
  seatSubs.forEach((f) => f());
}
/* `line`: the game is a Ranked line game (GameState.ranked), not a rated Quick Play one (Add ping: heldLineRoom) */
export function keepRankedSeat(room: string, secs: number, queue?: string, line?: boolean) {
  try {
    localStorage.setItem(SEAT_KEY, JSON.stringify({ room, until: Date.now() + secs * 1000, duel: queue === 'duel' || undefined, line: line || undefined }));
  } catch {
    /* storage off: no prompt, reconnecting by opening the game still works */
  }
  seatSubs.forEach((f) => f());
}
export function forgetRankedSeat(room?: string) {
  try {
    const v = readSeat();
    if (!v || !room || v.room === room) localStorage.removeItem(SEAT_KEY);
  } catch {
    /* nothing kept */
  }
  seatSubs.forEach((f) => f());
}

function RejoinBanner({ path }: { path: string }) {
  const [seat, setSeat] = useState(readSeat);
  /* read again when it changes (this tab, another tab's storage event) and when the hold runs out; no timer while
     nothing is held (perf #17: a 1 s timer ran on every page) */
  useEffect(() => {
    const again = () => setSeat(readSeat());
    seatSubs.add(again);
    addEventListener('storage', again);
    return () => {
      seatSubs.delete(again);
      removeEventListener('storage', again);
    };
  }, []);
  useEffect(() => {
    if (!seat) return;
    const t = setTimeout(() => setSeat(readSeat()), Math.max(0, seat.until - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [seat]);
  /* in that game already: nothing to say */
  const here = path === '/play' && (new URLSearchParams(location.search).get('room') === seat?.room || playingRoom === seat?.room);
  /* the countdown: once a second while it shows */
  const [, tick] = useState(0);
  const shown = !!seat && !here;
  useEffect(() => {
    if (!shown) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [shown]);
  if (!seat || here) return null;
  const left = Math.max(0, Math.ceil((seat.until - Date.now()) / 1000));
  return (
    <div className={`wd-rejoin${busyPath(path) ? ' in-game' : ''}`} role="status" data-testid="rejoin-ranked">
      <div className="wd-ready-text">
        <b>Rejoin your ranked game</b>
        <span>Your seat is held for <em>{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</em>{seat.duel ? ', then you forfeit' : ', then it counts as a loss'}.</span>
      </div>
      <div className="wd-ready-actions">
        <button className="btn primary sm" onClick={() => { const to = `/play?room=${encodeURIComponent(seat.room)}`; navigate(to, false, !rankedLeaveAsk(to)); }}>Rejoin</button>
      </div>
    </div>
  );
}
