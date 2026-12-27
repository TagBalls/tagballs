import { openGameTab } from '../lib/gameTabFind';
import { useEffect, useState } from 'react';
import { getSettings, useSettings, type Settings } from '../lib/settings';
import { api } from '../lib/api';
import { subscribeGroup, groupState } from '../lib/group';
import { onPulse } from '../lib/pulse';
import { navigate } from '../lib/router';
import { isGamePath } from '../lib/social';
import type { Note, SocialPoll, SocialUser } from '../../shared/social';
import { Avatar, shown } from './avatar';
import './liveBanner.css';

type BannerKind = 'liveMsg' | 'liveFriends' | 'liveInvites' | 'liveGifts' | 'liveGroup';
interface Banner {
  key: number;
  kind: BannerKind;
  from?: SocialUser | null;
  /* the words after the name */
  text: string;
  src?: string;
  open?: () => void;
}
const BANNER_MS = 4000;
const queue: Banner[] = [];
const subs = new Set<() => void>();
let seq = 0;
const bannerOn = (s: Settings, kind: BannerKind) => s.liveBanners !== false && s[kind] !== false;
/* a banner, if the settings let it show */
export function pushBanner(b: Omit<Banner, 'key'>) {
  /* (only while you're here: a hidden tab gets the desktop notification instead, lib/social.ts) */
  if (!bannerOn(getSettings(), b.kind) || (typeof document !== 'undefined' && document.hidden)) return;
  queue.push({ ...b, key: ++seq });
  subs.forEach((f) => f());
}

let notesSeen = -1, noteId = -1;
const noteText = (n: Note): [BannerKind, string, (() => void) | undefined] | null => {
  /* (from a game page, the game opens in a new tab: kept, so "Show me that tab" can bring it up, lib/gameTabFind.ts) */
  const go = n.join ? () => (isGamePath() ? openGameTab(n.join!) : navigate(n.join!)) : undefined;
  if (n.kind === 'accepted') return ['liveFriends', 'accepted your friend request', n.actor ? () => navigate(`/u/${encodeURIComponent(n.actor!.name)}`) : undefined];
  if (n.kind === 'invite') return ['liveInvites', n.share ? `invited you to ${n.share.role === 'editor' ? 'edit' : 'view'} ${n.share.map}` : n.join?.startsWith('/group/') ? `invited you to ${n.map || 'their group'}` : `invited you to a game${n.map ? ` on ${n.map}` : ''}`, go];
  if (n.kind === 'notice') return ['liveGifts', n.text ?? '', go];
  if (n.kind === 'wall') return ['liveGifts', 'posted on your wall', go];
  if (n.kind === 'forum') return ['liveGifts', `${n.why === 'mention' ? 'mentioned you in' : n.why === 'reply' ? 'replied to your post in' : 'posted in'} ${n.title ?? 'a thread'}`, go];
  if (n.kind === 'call') return ['liveInvites', n.text ?? 'A game you were called to', go];
  return null;
};
onPulse('social', (p: SocialPoll) => {
  const n = p.notes ?? 0;
  const was = notesSeen;
  notesSeen = n;
  if (was < 0 || n <= was || getSettings().liveBanners === false) return;
  void api<{ notifications: Note[] }>('/notifications').then((r) => {
    const fresh = r.notifications.filter((x) => !x.read && x.id > noteId);
    noteId = Math.max(noteId, ...r.notifications.map((x) => x.id));
    for (const x of fresh.reverse()) {
      const t = noteText(x);
      if (t && t[1]) pushBanner({ kind: t[0], from: x.actor, text: t[1], open: t[2] });
    }
  }).catch(() => {});
});
/* (the first notifications answer sets where we are, so old ones never banner) */
let primed = false;
onPulse('social', () => {
  if (primed) return;
  primed = true;
  void api<{ notifications: Note[] }>('/notifications').then((r) => (noteId = Math.max(noteId, ...r.notifications.map((x) => x.id), 0))).catch(() => {});
});

/* your group starting a game you're not in (on another page than its own) */
let groupGame = { code: '', seq: -1 };
subscribeGroup(() => {
  const g = groupState();
  const s = g.view?.game?.seq ?? 0;
  if (!g.code || !g.view) return;
  if (groupGame.code !== g.code) {
    groupGame = { code: g.code, seq: s };
    return;
  }
  if (s > groupGame.seq && g.view.game && !g.view.game.warmup) {
    const join = g.view.game.join;
    const mine = location.pathname === `/group/${g.code}` || isGamePath();
    if (!mine) pushBanner({ kind: 'liveGroup', text: 'Your group started a game', open: () => navigate(join) });
  }
  groupGame.seq = s;
});

export function LiveBanners() {
  const s = useSettings();
  const [now, setNow] = useState<Banner | null>(null);
  const [out, setOut] = useState(false);
  useEffect(() => {
    const next = () => setNow((cur) => cur ?? queue.shift() ?? null);
    subs.add(next);
    next();
    return () => void subs.delete(next);
  }, []);
  useEffect(() => {
    if (!now) return;
    setOut(false);
    const a = setTimeout(() => setOut(true), BANNER_MS);
    const b = setTimeout(() => setNow(queue.shift() ?? null), BANNER_MS + 320);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [now]);
  if (!now || s.liveBanners === false) return null;
  return (
    <button
      key={now.key}
      type="button"
      className={`live-banner${out ? ' out' : ''}`}
      data-testid="live-banner"
      data-src={now.src ?? now.kind}
      role="status"
      onClick={() => {
        now.open?.();
        setOut(true);
        setTimeout(() => setNow(queue.shift() ?? null), 300);
      }}
    >
      {now.from && <Avatar u={now.from} size={18} />}
      <span className="live-banner-text">
        {now.from && <b>{shown(now.from)}</b>}
        <span>{now.text}</span>
      </span>
    </button>
  );
}
