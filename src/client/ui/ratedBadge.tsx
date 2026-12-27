/* Ranked or not (shared/rated.ts): the badge under the who's-here pill, its notices, the rating line on the end
   screen, and the tier badge (shared/ranks.ts) on the player card and the profile. The room sends `{ t: 'rated' }`
   only when something changes; the countdowns are worked out here from the server clock. */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { SEASON_PLACEMENT, seasonLabel } from '../../shared/rankedSeason';
import { createPortal } from 'react-dom';
import type { GameClient } from '../game/client';
import { onRowsCame, rankedWantsRows } from '../game/sbDemand';
import { TICK_RATE } from '../../shared/constants';
import { liveRanked, type PlayerVerdict, type RatedVerdict } from '../../shared/rated';
import { PLACEMENT_GAMES, RATED_QUEUE_LABEL, TIERS, tierChange, tierFor, type RankInfo, type RatedQueue, type TierId } from '../../shared/ranks';
import { api } from '../lib/api';
import { qpXpNote, type QpXpView } from '../../shared/qpXpRule';
import { refreshFreeLeaves } from '../lib/leaveLoss';
import './ratedBadge.css';

/* ---------- the live status, per game client ---------- */

/* hold: leaving now holds your ranked seat this many seconds (the in-app leave question, Play.tsx) */
/* leave: leaving now counts as a leave (shared/leaveLoss.ts): a loss, or one of today's free ones */
/* qp: the Quick Play XP bonus this game pays now (shared/qpXpRule.ts), for the note beside the badge */
type Status = { game: RatedVerdict; you?: PlayerVerdict; hold?: number; leave?: boolean; qp?: QpXpView };
const views = new WeakMap<object, Status>();
function statusNow(client: GameClient): Status | undefined {
  const m = client.lastRated;
  if (!m) return undefined;
  let s = views.get(m);
  if (!s) views.set(m, (s = { game: m.game, you: m.you, hold: m.hold, leave: !!m.leave, qp: m.qp }));
  return s;
}
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
/* the ranked queue of the game on screen (from the room's rated status), for the in-game player card */
let liveQueue: RatedQueue | undefined;
export const liveRatedQueue = () => liveQueue;

/* The room's status: what the client already has when this mounts, then each change through the client's own message
   path (GameClient.onRoomMsg), so it survives World's goto to the room's server, a redial and the move to WebTransport. */
function useRatedFeed(client: GameClient, onChange: (now: Status, was: Status | undefined) => void) {
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    let was: Status | undefined;
    const take = () => {
      const now = statusNow(client);
      if (!now || now === was) return;
      const before = was;
      was = now;
      liveQueue = now.game.queue;
      /* leaving starts to count: get today's free leaves now, so the leave question can say at once */
      if (now.leave && !before?.leave) refreshFreeLeaves();
      cb.current(now, before);
      notify();
    };
    take();
    const off = client.onRoomMsg((m) => m.t === 'rated' && take());
    return () => {
      off();
      liveQueue = undefined;
    };
  }, [client]);
}

function useStatus(client: GameClient) {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => statusNow(client),
  );
}

/* leaving this game now holds your seat (shared/rated.ts): how long, and the queue, for the leave question */
export function rankedHold(client: GameClient): { secs: number; queue?: RatedQueue } | null {
  const s = statusNow(client);
  return s?.hold ? { secs: s.hold, queue: s.game.queue } : null;
}

/* a ranked game (or one waiting to be), any phase: lib/autoUpdate.ts never loads a new build in one */
export const rankedRoom = (client: GameClient) => {
  const s = statusNow(client);
  return !!s && (s.game.rated || s.game.code === 'pending');
};

/* rankedRoom, kept current as the room's status changes (ui/groupChip.tsx: no Back to group in a ranked game) */
export function useRankedRoom(client: GameClient | undefined): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => !!client && rankedRoom(client),
  );
}

/* leaving this game now counts as a leave (shared/leaveLoss.ts), for the leave question */
export const leaveCounts = (client: GameClient) => !!statusNow(client)?.leave;

/* a ranked game being played (room.ts rankedLive): its seats come from the ranked line, never a spectator's join
   (game/spotJoinLive.ts) */
export function rankedSeatsLocked(client: GameClient) {
  const s = statusNow(client), ph = client.state.phase;
  return !!s && (s.game.rated || s.game.code === 'pending') && (ph === 'playing' || ph === 'overtime');
}

/* your seconds played this game (cell 14 of your row; none yet this game: 0, game/client.ts rowsNow) */
const playedTicks = (client: Pick<GameClient, 'rowsNow' | 'you'>) => (client.rowsNow().get(client.you)?.[14] ?? 0) * TICK_RATE;
const rankedNow = (client: GameClient, s: Status) => liveRanked(s.game, s.you, client.serverTickNow(performance.now()), playedTicks(client));

/* ---------- the badge ---------- */

const Star = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden><path d="M12 3.2l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6-4.5-4.2 6.1-.7z" fill="currentColor" /></svg>
);

/* Top left, under the who's-here pill (it moves as that pill does). Hover or tap: why, and what's missing. */
export function RankedBadge({ client, hidden }: { client: GameClient; hidden?: boolean }) {
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<{ key: number; text: string; on: boolean; long?: boolean } | null>(null);
  const lateSaid = useRef(false);
  const [, tick] = useState(0);
  useRatedFeed(client, (now, was) => {
    const yes = now.game.rated && (!now.you || now.you.counts);
    if (now.you?.code === 'late' && !lateSaid.current) {
      lateSaid.current = true;
      setToast({ key: Date.now(), text: now.you.why!, on: false, long: true });
      return;
    }
    if (!was) return;
    const before = was.game.rated && (!was.you || was.you.counts);
    if (yes !== before) setToast({ key: Date.now(), text: yes ? 'This game is now ranked' : `Not ranked: ${rankedNow(client, now).why ?? ''}`, on: yes });
  });
  const s = useStatus(client);
  const live = rankedNow.bind(null, client);
  const view = s ? live(s) : null;
  /* the countdowns move every second */
  const counting = !!s && !!view?.why && /\d:\d\d|more minute/.test(view.why);
  useEffect(() => {
    if (!counting) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [counting]);
  /* (the scoreboard on demand, game/sbDemand.ts: your seconds played every second while you count in a ranked game, or will once it turns ranked) */
  const wantRows = rankedWantsRows(s, client.state.phase, !!hidden);
  useEffect(() => {
    if (!wantRows) return;
    client.sbRanked = true;
    client.sbCheck();
    return () => {
      client.sbRanked = false;
      client.sbCheck();
    };
  }, [client, wantRows]);
  /* drawn again the moment those rows come (your seconds played), not only on the countdown's 1 s tick */
  useEffect(() => (wantRows ? onRowsCame(client, () => tick((n) => n + 1)) : undefined), [client, wantRows]);
  /* under the who's-here pill (which changes size and place on phones), after the recording dot when it's there */
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    /* in the HUD's top-left row (Play.tsx .hud-tl-row) the row lays it out */
    if (parent.classList.contains('hud-tl-row')) return;
    const place = () => {
      const rc = parent.querySelector<HTMLElement>(':scope > .room-count');
      const rec = parent.querySelector<HTMLElement>(':scope > .rec-dot');
      const row = rc ? rc.offsetTop + rc.offsetHeight + 6 : 48;
      /* beside the dot when it has a row of its own (on phones the pill sits lower and the dot is under it) */
      if (rec && (!rc || rec.offsetTop >= row - 8)) {
        el.style.left = `${rec.offsetLeft + rec.offsetWidth + 8}px`;
        el.style.top = `${rec.offsetTop + (rec.offsetHeight - el.offsetHeight) / 2}px`;
      } else {
        el.style.left = rc ? `${rc.offsetLeft}px` : '12px';
        el.style.top = `${row}px`;
      }
    };
    place();
    const ro = new ResizeObserver(place);
    for (const x of parent.querySelectorAll<HTMLElement>(':scope > .room-count, :scope > .rec-dot')) ro.observe(x);
    /* the pill and the dot come and go */
    const mo = new MutationObserver(() => {
      ro.disconnect();
      for (const x of parent.querySelectorAll<HTMLElement>(':scope > .room-count, :scope > .rec-dot')) ro.observe(x);
      place();
    });
    mo.observe(parent, { childList: true });
    addEventListener('resize', place);
    return () => {
      ro.disconnect();
      mo.disconnect();
      removeEventListener('resize', place);
    };
  }, [hidden, !!s]);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    addEventListener('pointerdown', close, true);
    return () => removeEventListener('pointerdown', close, true);
  }, [open]);
  const toasts = typeof document !== 'undefined' ? document.querySelector('.play .toasts') : null;
  const note = toast && toasts
    ? createPortal(
        <div key={toast.key} className={`toast ranked-toast${toast.on ? ' on' : ''}${toast.long ? ' long' : ''}`} onAnimationEnd={() => setToast((t) => (t?.key === toast.key ? null : t))}>
          <span className="toast-ico"><Star /></span>
          <span>{toast.text}</span>
        </div>,
        toasts,
      )
    : null;
  if (hidden || !s || !view || client.state.phase === 'ended' || s.game.code === 'custom' || s.game.code === 'private') return note;
  return (
    <>
      <div ref={box} className={`ranked-badge${view.ranked ? ' on' : ''}${open ? ' open' : ''}`}>
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={view.ranked ? `Ranked${view.why ? `. ${view.why}` : ''}` : `Unranked. ${view.why ?? ''}`}>
          <Star size={11} />
          {view.ranked ? 'Ranked' : 'Unranked'}
        </button>
        {/* the Quick Play XP bonus, while it applies (signed-in players on a team: guests earn no XP) */}
        {s.qp && s.you && client.me?.registered && !view.ranked && <span className="qp-xp-note" data-testid="qp-xp-note">{qpXpNote(s.qp)}</span>}
        <div className="ranked-pop" role="tooltip">
          {view.ranked ? <b>{s.you ? `Counts for your ${s.game.queue ? `${RATED_QUEUE_LABEL[s.game.queue]} ` : ''}rating` : 'This game is ranked'}</b> : <b>Not ranked</b>}
          {view.why && <span>{view.why}</span>}
        </div>
      </div>
      {note}
    </>
  );
}

/* ---------- tier badges ---------- */

const SHAPES: Record<TierId | 'none', React.ReactNode> = {
  /* a struck coin */
  bronze: <><circle cx="12" cy="12" r="9" fill="var(--tier)" /><circle cx="12" cy="12" r="5.2" fill="none" stroke="rgba(0,0,0,.32)" strokeWidth="1.6" /></>,
  /* a plain shield */
  silver: <><path d="M12 2.6 20 5.6v6c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10v-6z" fill="var(--tier)" /><path d="m8 11 4 3 4-3" fill="none" stroke="rgba(0,0,0,.35)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></>,
  /* a shield with a star */
  gold: <><path d="M12 2.6 20 5.6v6c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10v-6z" fill="var(--tier)" /><path d="m12 7.4 1.4 2.9 3.2.4-2.3 2.2.6 3.1L12 14.5 9.1 16l.6-3.1-2.3-2.2 3.2-.4z" fill="rgba(0,0,0,.34)" /></>,
  /* a cut hexagon */
  platinum: <><path d="M12 2 20.7 7v10L12 22l-8.7-5V7z" fill="var(--tier)" /><path d="M12 6.4 16 8.7v4.6L12 15.6 8 13.3V8.7z" fill="none" stroke="rgba(0,0,0,.32)" strokeWidth="1.6" /><path d="M12 15.6V22" stroke="rgba(0,0,0,.2)" strokeWidth="1.2" /></>,
  diamond: <><path d="M7 3.5h10L21.5 9 12 21.5 2.5 9z" fill="var(--tier)" /><path d="M2.5 9h19M9.5 3.5 8 9l4 12.5L16 9l-1.5-5.5" fill="none" stroke="rgba(0,0,0,.3)" strokeWidth="1.3" strokeLinejoin="round" /></>,
  /* a crown */
  champion: <><path d="M3 7.5 7.6 12 12 4.5 16.4 12 21 7.5 19 18H5z" fill="var(--tier)" /><path d="M5 20.5h14" stroke="var(--tier)" strokeWidth="2.2" strokeLinecap="round" /><circle cx="12" cy="13.5" r="1.8" fill="rgba(0,0,0,.32)" /></>,
  /* still placing */
  none: <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3.2 2.6" />,
};

export function TierBadge({ tier, size = 18 }: { tier: TierId | null; size?: number }) {
  const t = tier ? TIERS.find((x) => x.id === tier) : null;
  return (
    <svg className={`tier-badge t-${tier ?? 'none'}`} width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={t ? t.name : 'Unranked'} style={{ ['--tier' as string]: t?.color ?? 'currentColor' }}>
      {SHAPES[tier ?? 'none']}
    </svg>
  );
}

export const tierName = (tier: TierId | null) => TIERS.find((x) => x.id === tier)?.name ?? 'Unranked';

/* "Gold · 1042 · #57" or "Unranked · 3 of 10 placement games" */
export function RankLine({ info, number = true }: { info: RankInfo; number?: boolean }) {
  return (
    <span className={`rank-line${info.tier ? ` t-${info.tier}` : ' none'}`}>
      <TierBadge tier={info.tier} size={18} />
      <b className="rank-tier">{tierName(info.tier)}</b>
      {info.tier ? (
        <>
          {number && <span className="rank-num">{info.rating}</span>}
          {info.rank && <span className="rank-place" title={`Place on the ${info.queue ? `${RATED_QUEUE_LABEL[info.queue]} ` : ''}Rating board`}>#{info.rank}</span>}
        </>
      ) : (
        <span className="rank-num muted">{Math.min(info.rated, PLACEMENT_GAMES)} of {PLACEMENT_GAMES} placement games</span>
      )}
    </span>
  );
}

/* the player card: one cheap call per player and queue (CTF unless asked), kept for a minute */
const cardCache = new Map<string, { at: number; info: RankInfo | null }>();
export function CardRank({ user, queue = 'ctf' }: { user: string; queue?: RatedQueue }) {
  const key = `${queue}:${user}`;
  const hit = cardCache.get(key);
  const [info, setInfo] = useState<RankInfo | null | undefined>(hit && Date.now() - hit.at < 60_000 ? hit.info : undefined);
  useEffect(() => {
    const c = cardCache.get(key);
    if (c && Date.now() - c.at < 60_000) return setInfo(c.info);
    let live = true;
    api<RankInfo>(`/rank/${encodeURIComponent(user)}${queue === 'ctf' ? '' : `?queue=${queue}`}`)
      .then((r) => {
        cardCache.set(key, { at: Date.now(), info: r });
        if (live) setInfo(r);
      })
      .catch(() => live && setInfo(null));
    return () => {
      live = false;
    };
  }, [key]);
  if (info === null) return null;
  return <div className="pcard-rank">{info ? <RankLine info={info} /> : <span className="rank-line muted">…</span>}</div>;
}

/* ---------- the end screen ---------- */

/* Next to "You earned": the rating before and after, the tier and its change, or why it wasn't ranked. */
export function EndRating({ client }: { client: GameClient }) {
  const s = useStatus(client);
  const r = client.end?.rated;
  if (r?.counts && r.before !== undefined && r.after !== undefined) {
    const before = Math.round(r.before), after = Math.round(r.after), d = after - before;
    const games = r.games ?? PLACEMENT_GAMES;
    const placed = games >= PLACEMENT_GAMES;
    const change = tierChange(r.before, r.after, games - 1, games);
    const tier = placed ? tierFor(r.after).id : null;
    const board = `${r.queue ? `${RATED_QUEUE_LABEL[r.queue]} ` : ''}board`;
    return (
      <div className="end-mini ranked">
        <span className="k">Ranked{r.queue ? ` · ${RATED_QUEUE_LABEL[r.queue]}` : ''}</span>
        <span className="v">
          <TierBadge tier={tier} size={20} />
          <span className="end-rating">{before} <span className="arrow">→</span> {after}</span>
          <span className={`end-delta ${d > 0 ? 'up' : d < 0 ? 'down' : 'flat'}`}>{d > 0 ? `+${d}` : d < 0 ? `−${-d}` : '±0'}</span>
        </span>
        <span className="s">
          {change ? <span className={`tier-note${/^Dropped/.test(change) ? ' down' : ''}`}>{change}</span> : <span>{tierName(tier)}</span>}
          {placed ? r.rank ? <span>#{r.rank} on the {board}</span> : null : <span>{games} of {PLACEMENT_GAMES} placement games</span>}
          {/* what scaled the change (shared/rated.ts ratingDelta): "played 40%", "a man down 50%", "left" */}
          {r.note && <span className="end-rate-note">{r.note === 'left' ? 'You left: a loss' : r.note}</span>}
          {/* the ranked season (shared/rankedSeason.ts): placement, then the season rating and board place */}
          {r.season && (
            <span className="end-season" data-testid="end-season">
              {seasonLabel(r.season.n)}: {r.season.games < SEASON_PLACEMENT ? `${r.season.games} of ${SEASON_PLACEMENT} placement games` : `${Math.round(r.season.after)}${r.season.rank ? `, #${r.season.rank}` : ''}`}
            </span>
          )}
        </span>
      </div>
    );
  }
  /* not ranked: the saved reason, or (guests, short stays) the last thing the room said */
  const why = r && !r.counts ? r.why : !r && s?.you && !s.you.counts ? s.you.why : !r && s && !s.you && !s.game.rated ? s.game.why : null;
  const plain = client.room?.private ? 'Custom game' : null;
  return (
    <div className="end-unranked" data-testid="end-unranked">
      { }
      <span><b>Unranked</b>{why ? `: ${why}` : plain ? `: ${plain}` : ''}</span>
      { }
      <a href="/learn" target="_blank" rel="noopener" className="end-why-link" data-testid="end-why-link">What counts?</a>
    </div>
  );
}
