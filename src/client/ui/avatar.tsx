/* A player's small picture (shared/avatars.ts), one renderer for everywhere a player is shown small: the top bar's
   who's-talking, friends, group rows, the players list, teams, walls and chats (ui/social.tsx Avatar uses it).
   - a picked picture: drawn here as SVG from its preset (shapes, creatures, badges), no images;
   - their ball: their skin in their Ball color or color style (no team), drawn once by the game's renderer into a
     small image kept per look and size (so a list of fifty friends draws a look once), with their flair on it;
   - nothing known: the first letter of their name on a color from the name, with their flair if any. */
import { useEffect, useState, type ReactNode } from 'react';
import { letterColor, parseAvatar, type AvatarPreset } from '../../shared/avatars';
import { FFA_OWN, ffaIndex } from '../../shared/ffaColors';
import { artBare, loadArtBare } from './previewLoop';

import { Flair } from './bits';
import './avatar.css';
import { rememberLook } from './avatarLooks';

/* the ball's picture by look and pixel size, made once */
const balls = new Map<string, string>();
function ballPic(skin: string, color: string, px: number): string | null {
  const key = `${skin}:${color}:${px}`;
  const got = balls.get(key);
  if (got) return got;
  const A = artBare();
  if (!A) return null;
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d')!;
  /* no team: their Ball color (or style); else the skin's own look; else a plain sky blue */
  const i = ffaIndex(color);
  const body = i >= 0 ? FFA_OWN + i : FFA_OWN;
  const R = 0.5, S = (px * 0.46) / R;
  g.setTransform(S, 0, 0, S, px / 2, px / 2);
  A.drawBall(g, 0, 0, body, false, 0, 1, { phase: 0.6, ux: 1, uy: 0 }, skin === 'classic' ? undefined : skin);
  const url = c.toDataURL();
  balls.set(key, url);
  return url;
}
function useBallPic(skin: string, color: string, px: number, on: boolean) {
  const [, bump] = useState(0);
  const url = on ? ballPic(skin, color, px) : null;
  useEffect(() => {
    if (!on || url) return;
    let live = true;
    void (loadArtBare()).then(() => live && bump((n) => n + 1), () => {});
    return () => {
      live = false;
    };
  }, [on, url, skin]);
  return url;
}

/* a picked picture: its two-color disc and its motif, in a 32 unit box */
function Motif({ p }: { p: AvatarPreset }): ReactNode {
  const f = p.fg, d = 'rgba(0,0,0,0.55)';
  switch (p.id) {
    case 'round': return <circle cx="16" cy="16" r="8" fill={f} />;
    case 'box': return <rect x="9" y="9" width="14" height="14" fill={f} />;
    case 'peak': return <path d="M16 7 25 24H7Z" fill={f} />;
    default: return null;
  }
}

/* one picture, `size` px across; `flair` shows on a ball or a letter, small, at the bottom right */
export function PlayerAvatar({ name, av, flair, size = 22, className = '' }: { name: string; av?: string | null; flair?: string | null; size?: number; className?: string }) {
  const src = parseAvatar(av);
  if (av || flair) rememberLook(name, av, flair);
  /* (a ball's picture at least 64 px: a page's box may show it bigger than `size`) */
  const px = Math.max(64, Math.round(size * Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)));
  const url = useBallPic(src.k === 'ball' ? src.skin : '', src.k === 'ball' ? src.color : '', px, src.k === 'ball');
  const badge = flair && src.k !== 'pic' && size >= 18 ? <span className="pav-flair"><Flair id={flair} size={Math.round(size * 0.55)} /></span> : null;
  if (src.k === 'pic') {
    const p = src.preset, gid = `pav-${p.id}`;
    return (
      <span className={`pav pic ${className}`} style={{ width: size, height: size }} data-av={`p:${p.id}`} title={undefined}>
        <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden>
          <defs><radialGradient id={gid} cx="38%" cy="32%" r="75%"><stop offset="0" stopColor={p.bg[0]} /><stop offset="1" stopColor={p.bg[1]} /></radialGradient></defs>
          <circle cx="16" cy="16" r="16" fill={`url(#${gid})`} />
          <Motif p={p} />
        </svg>
      </span>
    );
  }
  if (src.k === 'ball' && url) {
    return (
      <span className={`pav ball ${className}`} style={{ width: size, height: size }} data-av={av ?? ''}>
        <img src={url} width={size} height={size} alt="" />
        {badge}
      </span>
    );
  }
  return (
    <span className={`pav letter ${className}`} style={{ width: size, height: size, background: letterColor(name), fontSize: Math.round(size * 0.52) }} data-av="letter">
      {(name.trim()[0] ?? '?').toUpperCase()}
      {badge}
    </span>
  );
}

/* a player's shown name: their display name, else their account name */
export const shown = (u: { name: string; displayName?: string | null }) => u.displayName || u.name;
/* a player's small picture: their picked picture, their ball with their flair, or their first letter; it fills the box
   the page gives .fr-avatar (ui/social.tsx re-exports it) */
export function Avatar({ u, size = 22 }: { u: { name: string; displayName?: string | null; flair?: string | null; av?: string }; size?: number }) {
  return <span className="fr-avatar has-pav"><PlayerAvatar name={shown(u)} av={u.av} flair={u.flair} size={size} className="fill" /></span>;
}
