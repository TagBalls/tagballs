import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../lib/api';
import { friendsLine, type WhoPerson, type WhoView } from '../../shared/gamesWho';
import { botTagText, type BotLevel } from '../../shared/protocol';
import { Flair } from './bits';
import { FlairSlot } from './botTag';

import './gamesWho.css';

const WHO_OPEN_MS = 150;
const WHO_TTL = 5_000;
const cache = new Map<string, { at: number; p: Promise<WhoView> }>();
function whoOf(id: string): Promise<WhoView> {
  const c = cache.get(id);
  if (c && Date.now() - c.at < WHO_TTL) return c.p;
  const p = api<WhoView>(`/rooms/${encodeURIComponent(id)}/who`);
  cache.set(id, { at: Date.now(), p });
  p.catch(() => cache.delete(id));
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return p;
}

const TEAM_WORD: Record<number, string> = { 1: 'Red', 2: 'Blue', 3: 'Green', 4: 'Gold' };
const TEAM_CLS: Record<number, string> = { 1: 'red', 2: 'blue', 3: 'gw-green', 4: 'gw-gold' };

function Person({ p }: { p: WhoPerson }) {
  return (
    <li className={`gw-p${p.friend ? ' gw-friend' : ''}${p.anon ? ' gw-anon' : ''}`} data-testid="gw-person" data-friend={p.friend ? '1' : undefined} data-anon={p.anon ? '1' : undefined} data-bot={p.bot ? '1' : undefined}>
      <FlairSlot p={{ bot: !!p.bot, botLevel: p.level as BotLevel | undefined, flair: p.flair ?? null }} size={14}>{p.flair ? <Flair id={p.flair} size={14} still /> : null}</FlairSlot>
      <span className="gw-name">{p.name}</span>
      {p.user && null}
      {p.you && <span className="gw-tag">You</span>}
      {p.friend && <span className="gw-tag gw-tag-friend">Friend</span>}
      {p.bot && <span className="gw-tag">{botTagText({ botLevel: p.level as BotLevel | undefined })}</span>}
    </li>
  );
}

function WhoCard({ id, anchor, onEnter, onLeave }: { id: string; anchor: HTMLElement; onEnter: () => void; onLeave: () => void }) {
  const [view, setView] = useState<WhoView | null>(null);
  const [err, setErr] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number; width: number } | null>(null);
  useEffect(() => {
    let dead = false;
    whoOf(id).then((v) => !dead && setView(v), () => !dead && setErr(true));
    return () => {
      dead = true;
    };
  }, [id]);
  /* under the row's left part (never over its own buttons), or above it near the bottom of the window */
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const acts = anchor.querySelector('.games-actions')?.getBoundingClientRect();
    const right = acts && acts.left > r.left + 200 ? acts.left - 8 : r.right;
    const width = Math.max(220, Math.min(380, right - r.left - 12, window.innerWidth - 16));
    const h = box.current?.offsetHeight ?? 160;
    const left = Math.max(8, Math.min(r.left + 12, window.innerWidth - width - 8));
    const below = r.bottom + 6;
    const top = below + h > window.innerHeight - 8 && r.top - h - 6 > 8 ? r.top - h - 6 : below;
    setAt({ left, top, width });
  }, [anchor, view, err]);
  const n = view?.friends ?? 0;
  return createPortal(
    <div ref={box} className="gw-card" role="tooltip" data-testid="gw-card" style={at ? { left: at.left, top: at.top, width: at.width } : { visibility: 'hidden', left: 0, top: 0 }} onPointerEnter={onEnter} onPointerLeave={onLeave} onClick={(e) => e.stopPropagation()}>
      {err ? (
        <p className="gw-muted">Couldn’t load who’s here.</p>
      ) : !view ? (
        <p className="gw-muted">Looking…</p>
      ) : view.known === false ? (
        <p className="gw-muted">Names aren’t shown for this game yet.</p>
      ) : (
        <>
          {n > 0 && <p className="gw-friends" data-testid="gw-friends">{friendsLine(n)}</p>}
          <div className="gw-teams">
            {view.teams.map((t) => (
              <div key={t.team} className="gw-team" data-team={t.team}>
                <b className={`gw-team-h ${TEAM_CLS[t.team] ?? ''}`}>{TEAM_WORD[t.team] ?? `Team ${t.team}`} <span className="gw-muted">{t.people.length}</span></b>
                <ul className="gw-list">{t.people.map((p, i) => <Person key={i} p={p} />)}</ul>
              </div>
            ))}
            {!view.teams.length && <p className="gw-muted">Nobody playing yet.</p>}
          </div>
          {view.specs > 0 && <p className="gw-muted gw-specs" data-testid="gw-specs">{view.specs} spectating</p>}
        </>
      )}
    </div>,
    document.body,
  );
}

/* the row's hover, focus and tap handling, and its card when open */
export function useWhoCard(id: string) {
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const later = (v: boolean, ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(v), ms);
  };
  const keep = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const key = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const down = (e: globalThis.PointerEvent) => {
      const t = e.target as Node;
      if (!row.current?.contains(t) && !(t as HTMLElement).closest?.('.gw-card')) setOpen(false);
    };
    addEventListener('keydown', key);
    addEventListener('pointerdown', down, true);
    return () => {
      removeEventListener('keydown', key);
      removeEventListener('pointerdown', down, true);
    };
  }, [open]);
  const rowProps = {
    ref: row,
    onPointerEnter: (e: PointerEvent) => e.pointerType === 'mouse' && later(true, WHO_OPEN_MS),
    onPointerLeave: (e: PointerEvent) => e.pointerType === 'mouse' && later(false, 120),
    onFocus: (e: FocusEvent) => e.target === e.currentTarget && later(true, WHO_OPEN_MS),
    onBlur: (e: FocusEvent) => !(e.relatedTarget as HTMLElement | null)?.closest?.('.gw-card') && later(false, 0),
    onKeyDownCapture: (e: KeyboardEvent) => e.key === 'Escape' && open && (e.stopPropagation(), setOpen(false)),
  };
  /* touch: the player count's tap (it's a button, so the row doesn't open the game) */
  const toggle = () => {
    clearTimeout(timer.current);
    setOpen((v) => !v);
  };
  const card = open && row.current ? <WhoCard id={id} anchor={row.current} onEnter={keep} onLeave={() => later(false, 120)} /> : null;
  return { open, rowProps, toggle, card };
}
