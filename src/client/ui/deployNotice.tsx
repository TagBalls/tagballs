import { useEffect, useRef, useState } from 'react';
import './deployNotice.css';
import { Logo } from './bits';
import { navigate } from '../lib/router';
import { setFailedPages } from '../lib/lazyPage';
/* (a page an automatic load brought: its own line says so, ui/UpdateNotice.tsx) */
import { dropReason, fast, liveNotice, pageBuild, poll, useUpdateState } from '../lib/updateNotice';
import { bannerText as bannerAt, localTime, minsLeft, noticePhase, type UpdateNotice } from '../../shared/updateNotice';
import { relWhen, zoneName } from '../lib/when';

/* the banner's line with the update's time in your own clock and zone, and how long until it when that is an hour or
   more ("Update at 3:00 AM PST, in 5 hours"; a11y time zones) */
const bannerText = (n: UpdateNotice, now: number) => bannerAt(n, now, (at) => `${localTime(at, now)} ${zoneName(at)}${minsLeft(n, now) >= 60 ? `, ${relWhen(at, now)}` : ''}`);
import { REJOIN_KEY } from '../game/earlySocket';
import { dropAct, dropReady, pressRetry, type Pressed } from '../game/tryAgain';

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

const TITLES = { update: 'Updating TagBalls', unreachable: 'Can’t reach TagBalls', maintenance: 'Down for maintenance' } as const;
const LINES = { update: 'Back in a moment.', unreachable: 'Check your connection, or try again in a moment.', maintenance: 'TagBalls is back soon.' } as const;

/* The outage screen. `onRetry` (default: ask the server again) runs on the button and when the countdown ends;
   `every`: seconds between automatic tries; `busy`: a press is on its way (the button stays off: one press an attempt). */
function OutageScreen({ kind, onRetry, every = 10, over = false, title, line, busy = false, children }: { kind: keyof typeof TITLES; onRetry?: (pressed: boolean) => void; every?: number; over?: boolean; title?: string; line?: string; busy?: boolean; children?: React.ReactNode }) {
  const [left, setLeft] = useState(every);
  const [trying, setTrying] = useState(false);
  const retryRef = useRef(onRetry);
  retryRef.current = onRetry;
  /* (`pressed`: the player's own press, not the countdown: game/tryAgain.ts) */
  const go = async (pressed = false) => {
    setTrying(true);
    try {
      if (retryRef.current) retryRef.current(pressed);
      else await poll();
    } finally {
      setTrying(false);
      setLeft(every);
    }
  };
  useEffect(() => {
    const t = setInterval(() => setLeft((x) => (x <= 1 ? 0 : x - 1)), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (left === 0 && !trying) void go();
  }, [left]);
  return (
    <div className={`dn-screen${over ? ' dn-over' : ''}`} role="alert" data-testid="outage" data-kind={kind}>
      <div className="dn-card">
        <Logo size={30} />
        <div className="dn-track" aria-hidden><i className={`dn-ball${kind === 'unreachable' ? ' dn-blue' : ''}`} /></div>
        <h1>{title ?? TITLES[kind]}</h1>
        <p>{line ?? LINES[kind]}</p>
        <span className="dn-small">{trying || busy ? 'Trying…' : `Trying again in ${left} s`}</span>
        <div className="dn-actions">
          <button className="btn primary" data-testid="outage-retry" disabled={trying || busy} onClick={() => void go(true)}>Retry</button>
          {children}
        </div>
      </div>
    </div>
  );
}

const STUCK_KEY = 'tb:update-tries';
async function freshReload() {
  let n = 0;
  try {
    n = Number(sessionStorage.getItem(STUCK_KEY) ?? 0) + 1;
    sessionStorage.setItem(STUCK_KEY, String(n));
  } catch {}
  if (n >= 2) {
    try {
      for (const r of (await navigator.serviceWorker?.getRegistrations?.()) ?? []) await r.unregister();
    } catch {}
    try {
      for (const k of await caches.keys()) await caches.delete(k);
    } catch {}
    const u = new URL(location.href);
    u.searchParams.set('fresh', String(Date.now()));
    location.replace(u.toString());
    return;
  }
  location.reload();
}
let failedShown = false;
function PageLoadFailed() {
  failedShown = true;
  return <OutageScreen kind="update" every={5} line="A new version just went live. Loading it." onRetry={() => void freshReload()} />;
}
/* a page that loaded: the next stuck tab starts counting again */
function clearUpdateTries() {
  try {
    sessionStorage.removeItem(STUCK_KEY);
  } catch {}
}
/* the same, offline: tries again once the connection is back */
function PageOffline() {
  return <OutageScreen kind="unreachable" title="You’re offline" line="This page needs the connection. It loads once you’re back." onRetry={() => navigator.onLine !== false && location.reload()} />;
}
setFailedPages(PageLoadFailed, PageOffline);
/* loaded and working for a while: forget the stuck count, and tidy the address after a fresh load */
setTimeout(() => {
  if (failedShown) return;
  clearUpdateTries();
  try {
    const u = new URL(location.href);
    if (u.searchParams.has('fresh')) {
      u.searchParams.delete('fresh');
      history.replaceState(history.state, '', u.toString());
    }
  } catch {}
}, 15_000);

/* rejoins in the last 2 minutes (so a room that keeps dropping us doesn't loop) */
function rejoinsRecent(add = false): number {
  let list: number[] = [];
  try {
    list = (JSON.parse(sessionStorage.getItem(REJOIN_KEY) ?? '[]') as number[]).filter((t) => Date.now() - t < 120_000);
    if (add) list.push(Date.now());
    sessionStorage.setItem(REJOIN_KEY, JSON.stringify(list));
  } catch {}
  return list.length;
}

/* The game's connection dropped (not a kick, not away): wait for the server, then load the same address again, which
   rejoins Quick Play or the same game. During an update it waits for the new version first. `restarted`: the room
   closed for a restart (1012, game/client.ts), so it says that rather than "Connection lost". */
export function GameDrop({ quickPlay, restarted }: { quickPlay?: boolean; restarted?: boolean }) {
  const [at] = useState(Date.now());
  const s = useUpdateState();
  const now = useNow(1000);
  /* (every second for the first 30 s: a deploy's room restart is back in a second or two, deployHandoff.ts) */
  useEffect(() => fast(5 * 60_000, 30_000), []);
  const reason = dropReason(s, now);
  const n = liveNotice(s, now);
  /* an update under way: wait for the new version (or the notice to end), up to 4 minutes */
  const deploying = !!n && noticePhase(n, now) === 'now' && s.info?.build === pageBuild() && now - at < 240_000;
  const ready = dropReady({ okAt: s.okAt, at, outage: s.outage, deploying });
  const auto = rejoinsRecent() < 3;
  const rejoin = () => {
    rejoinsRecent(true);
    location.reload();
  };
  /* the player's own press: a fresh attempt now, as a refresh (game/tryAgain.ts), whatever the site's answer; offline,
     when the network is back (the automatic rejoin stays armed meanwhile) */
  const [pressed, setPressed] = useState<Pressed | null>(null);
  const press = () => {
    const r = pressRetry();
    if (r !== 'again') setPressed(r);
  };
  useEffect(() => {
    if (ready && auto) rejoin();
  }, [ready]);
  const title = reason === 'update' ? 'The game server restarted for an update' : reason === 'maintenance' ? 'Down for maintenance' : restarted ? 'The game server restarted' : 'Connection lost';
  /* (the site's answer is late, not failed: still trying, not an outage; words only, the poll goes on) */
  const line = pressed === 'waiting' ? 'You’re offline. Rejoining when you’re back.' : ready ? 'Rejoining…' : deploying ? 'Rejoining when it’s back…' : s.slow ? 'Still trying…' : quickPlay ? 'Rejoining a game when it’s back…' : 'Rejoining this game when it’s back…';
  return (
    <OutageScreen kind={reason === 'drop' ? 'unreachable' : reason} over every={5} title={title} line={line} busy={!!pressed} onRetry={(p) => (p ? press() : dropAct({ pressed: false, ready, auto }) === 'rejoin' ? rejoin() : void poll())}>
      <button className="btn ghost" data-testid="drop-leave" onClick={() => navigate('/', false, true)}>Leave</button>
    </OutageScreen>
  );
}
