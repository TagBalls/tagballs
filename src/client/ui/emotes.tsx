import { useEffect, useState } from 'react';
import { EMOTE_ART, EMOTE_PAGE, EMOTE_SLOTS, emoteSrc } from '../../shared/emotes';

import './emotesWave.css';
import { DEFAULT_EMOTES } from '../../shared/unlocks';
import { useMe } from '../lib/me';
import { getSettings, useSettings } from '../lib/settings';
import { emoteKeyText, outerRingHow } from '../lib/emotePage';
import { useOwned } from '../lib/owned';

/* An emote as HTML: the Twemoji picture, the speech bubble for a text emote, or a canvas for the wave's drawn ones
   (game/emoteArt.ts: a still pose, playing its loop while `animate` or while the card it sits in is hovered). */
export function EmoteArt({ id, size = 32, animate }: { id: string; size?: number; animate?: boolean }) {
  const a = EMOTE_ART[id];
  if (!a) return null;
  if (a.text) return <span className="emote-bubble" style={{ fontSize: Math.round(size * 0.4) }}>{a.text}</span>;
  return <img className="emote-img" src={emoteSrc(id)} width={size} height={size} alt={a.name} draggable={false} />;
}

/* an emote slot's keys as you have them ("1", or "Alt 1" for the outer ring; lib/emotePage.ts emoteKeyText); "" unbound */
const emoteKeyLabel = (i: number) => emoteKeyText(i, getSettings().keys);
/* the wheel's first-use line goes once a key has sent an emote on this device (Play.tsx) */
export const KEY_EMOTE_USED = 'tb.emoteKeysUsed';
const keysUsed = () => { try { return localStorage.getItem(KEY_EMOTE_USED) === '1'; } catch { return true; } };

export function GameEmotes({ onSaved }: { onSaved: () => void }) {
  const me = useMe();
  const owned = useOwned(me?.id);
  if (me) return null;
  return (
    <div className="gm-emotes-guest">
      <p className="muted small"><a href="/account" target="_blank" rel="noopener">Sign in</a> to pick your emotes.</p>
      <div className="emote-row-guest">
        {DEFAULT_EMOTES.map((id, i) => (
          <span key={i} className="emote-key-guest"><b>{emoteKeyLabel(i)}</b>{id ? <EmoteArt id={id} size={26} /> : null}</span>
        ))}
      </div>
    </div>
  );
}

/* The game menu's entry: your nine keys at a glance; opens GameEmotes. */
export function GameEmotesEntry({ onOpen }: { onOpen: () => void }) {
  const me = useMe();
  const list = me?.cosmetics?.emotes ?? DEFAULT_EMOTES;
  return (
    <button className="gm-emote-entry" onClick={onOpen} aria-label="Emotes">
      {Array.from({ length: EMOTE_PAGE }, (_, i) => (
        <span key={i} className="gm-emote-key">
          <b>{emoteKeyLabel(i)}</b>
          {list[i] ? <EmoteArt id={list[i]} size={22} /> : <span className="emote-none" />}
        </span>
      ))}
      {EMOTE_SLOTS > EMOTE_PAGE && <span className="gm-emote-more muted small">+{list.slice(EMOTE_PAGE, EMOTE_SLOTS).filter(Boolean).length}</span>}
      <span className="gm-emote-go" aria-hidden>›</span>
    </button>
  );
}

export function EmoteWheel({ x, y, onPick, onClose, onFun }: { x: number; y: number; onPick: (slot: number, id: string) => void; onClose: () => void; onFun?: () => void }) {
  const me = useMe();
  const s = useSettings();
  const keyOf = (i: number) => emoteKeyText(i, s.keys);
  const [used] = useState(keysUsed);
  const list = me?.cosmetics?.emotes ?? DEFAULT_EMOTES;
  const inner = Array.from({ length: Math.min(EMOTE_PAGE, EMOTE_SLOTS) }, (_, i) => i).filter((i) => list[i]);
  const outer = Array.from({ length: EMOTE_SLOTS - EMOTE_PAGE }, (_, i) => i + EMOTE_PAGE).filter((i) => list[i]);
  const unbound = [...inner, ...outer].some((i) => !keyOf(i));
  const how = outerRingHow(s.keys);
  const firstKeys = keyOf(0) && keyOf(EMOTE_PAGE - 1) ? `Keys ${keyOf(0)} to ${keyOf(EMOTE_PAGE - 1)} send the inner ring.` : '';
  const hint = !used && outer.length > 0 && firstKeys && how ? `${firstKeys} ${how}` : '';
  const note = hint || (unbound ? 'Set a key in Settings' : '');
  const R = 74, R2 = 128, edge = (outer.length ? R2 : R) + 34;
  const cx = Math.min(Math.max(x, edge), window.innerWidth - edge);
  /* (room under it for the line) */
  const cy = Math.min(Math.max(y, edge), window.innerHeight - edge - (note ? 60 : 0));
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const item = (i: number, n: number, of: number, r: number, outerRing: boolean) => {
    const a = (n / of) * Math.PI * 2 - Math.PI / 2 + (outerRing ? Math.PI / of : 0);
    return (
      <button key={i} role="menuitem" className={`emote-wheel-item${outerRing ? ' outer' : ''}`} style={{ left: Math.cos(a) * r, top: Math.sin(a) * r }} data-slot={i} data-emote={list[i]}
        onPointerUp={(e) => { if (e.button === 0 || e.button === 1 || e.button === 2) onPick(i, list[i]); }} aria-label={EMOTE_ART[list[i]]?.name ?? list[i]}>
        <EmoteArt id={list[i]} size={outerRing ? 28 : 30} animate />
        { }
        {keyOf(i) && <b className="emote-keycap" data-key={keyOf(i)}>{keyOf(i)}</b>}
      </button>
    );
  };
  return (
    <div className="emote-wheel-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()} onMouseDown={(e) => e.button === 1 && e.preventDefault()} onContextMenu={(e) => { e.preventDefault(); onClose(); }}>
      <div className={`emote-wheel${outer.length ? ' two' : ''}`} style={{ left: cx, top: cy }} role="menu" aria-label="Emotes">
        {onFun && (
          <div className="wheel-tabs">
            <button onClick={onFun}>Fun</button>
          </div>
        )}
        {inner.map((i, n) => item(i, n, inner.length, R, false))}
        {outer.map((i, n) => item(i, n, outer.length, R2, true))}
        {note && (
          <p className="emote-wheel-note" style={{ top: (outer.length ? R2 : R) + 36 }} data-testid="emote-wheel-note">
            {note}
          </p>
        )}
      </div>
    </div>
  );
}

/* (the outer ring's strip, and both rings while the legend key is held: game/emoteLegendUi.tsx) */
