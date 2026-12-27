import { useState } from 'react';
import { linkSpans } from '../../shared/chatRules';
import { maskText } from '../../shared/profanity';
import { useMe } from '../lib/me';
import { IconShield } from './icons';
import './postText.css';

/* trailing punctuation isn't part of an address ("see example.com." or "(example.com)") */
const TRAIL = /[.,;:!?'")\]}]+$/;
const hrefOf = (t: string) => (/^https?:\/\//i.test(t) ? t : `https://${t.replace(/\s+/g, '').replace(/\[|\]|\(|\)|\{|\}/g, '').replace(/dot/gi, '.').replace(/\.+/g, '.')}`);

type Piece = { t: string; href?: string };
/* The pieces of a text (plain runs and links, masked), worked out once per text and setting and kept: a thread re-renders
   on every Thanks or edit, and the link scan and masking are the costly part (shared/chatRules.ts linkSpans). */
const pieceCache = new Map<string, Piece[]>();
export function postPieces(text: string, o: { slurs: boolean; swears: boolean }): Piece[] {
  const key = `${o.slurs ? 1 : 0}${o.swears ? 1 : 0}${text}`;
  const kept = pieceCache.get(key);
  if (kept) return kept;
  const m = { ...o, links: false };
  const out: Piece[] = [];
  let at = 0;
  for (const [a, b0] of linkSpans(text)) {
    const cut = text.slice(a, b0).replace(TRAIL, '');
    if (!cut || (/\s/.test(cut) && !/^https?:/i.test(cut))) continue;
    if (a > at) out.push({ t: maskText(text.slice(at, a), m) });
    let href: string | undefined = hrefOf(cut);
    try {
      const u = new URL(href);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') href = undefined;
    } catch {
      href = undefined;
    }
    out.push({ t: maskText(cut, m), ...(href ? { href } : {}) });
    at = a + cut.length;
  }
  if (at < text.length) out.push({ t: maskText(text.slice(at), m) });
  if (pieceCache.size > 500) pieceCache.delete(pieceCache.keys().next().value!);
  pieceCache.set(key, out);
  return out;
}

export const STAFF_LABEL = { admin: 'Staff: Admin', mod: 'Staff: Moderator' } as const;

/* "3m", "2h", "5d", then the date */
export function postAgo(t: number, now = Date.now()) {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 30 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}
/* (the hover text: your own zone, named) */
export const fullTime = (t: number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });

/* a random key for one send (the server drops a second send with the same key: a retry after a lost answer) */
export const sendKey = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 20);

type PostAsValue = 'me' | 'tagballs';
const postAsKept = new Map<string, PostAsValue>();
export function usePostAs(place: string, fallback: PostAsValue = 'me'): [PostAsValue, (v: PostAsValue) => void] {
  const me = useMe();
  const [v, set] = useState<PostAsValue>(() => postAsKept.get(place) ?? fallback);
  const choose = (x: PostAsValue) => {
    postAsKept.set(place, x);
    set(x);
  };
  return [me?.admin ? v : 'me', choose];
}
export function PostAs({ value, onChange }: { value: PostAsValue; onChange: (v: PostAsValue) => void }) {
  const me = useMe();
  if (!me?.admin) return null;
  return (
    <label className={`pt-as${value === 'tagballs' ? ' site' : ''}`} data-testid="post-as">
      <span>Post as</span>
      <select value={value} onChange={(e) => onChange(e.target.value === 'tagballs' ? 'tagballs' : 'me')} aria-label="Post as">
        <option value="me">{me.displayName || me.name}</option>
        <option value="tagballs">TagBalls</option>
      </select>
      {value === 'tagballs' && <IconShield size={13} />}
    </label>
  );
}
