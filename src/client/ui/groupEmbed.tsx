import { lazy, Suspense, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Clean } from '../lib/cleanText';
import { joinGroup, useGroup } from '../lib/group';
import { navigate } from '../lib/router';
import { isGamePath } from '../lib/social';
import { builtinMapNow, loadBuiltinMap } from '../lib/builtinMap';
import { openGameTab } from '../lib/gameTabFind';
import { linkSpans, ownLink } from '../../shared/chatRules';
import type { MapDef } from '../../shared/map';
import { peekGuestId } from './online';
import { IconMap, IconPlay, IconUsers } from './icons';
import './groupEmbed.css';

/* (the map picture draws with the game's renderer: loaded only when a map card shows) */
const MapPreview = lazy(() => import('./MapPreview').then((m) => ({ default: m.MapPreview })));

interface Info {
  code: string;
  name: string;
  size: number;
  max: number;
  plays?: string;
  live?: boolean;
  full?: boolean;
  locked?: boolean;
  member?: boolean;
  removed?: boolean;
}

/* one ask per key for 30 s, however many lines show it */
const asked = new Map<string, { at: number; p: Promise<unknown> }>();
function once<T>(key: string, get: () => Promise<T>, fresh = false): Promise<T> {
  const hit = asked.get(key);
  if (hit && !fresh && Date.now() - hit.at < 30_000) return hit.p as Promise<T>;
  const p = get();
  if (asked.size > 200) asked.clear();
  asked.set(key, { at: Date.now(), p });
  return p;
}
const groupInfo = (code: string, fresh = false) => once(`g:${code}`, () => api<Info>(`/groups/${code}/info?gid=${encodeURIComponent(peekGuestId())}`).catch(() => null), fresh);

/* What a link to our own site points at, or null. `ours`: ownLink passed it (any path); a bare path counts only for
   these three. */
type OwnTarget = { kind: 'group'; code: string } | { kind: 'game'; code: string } | { kind: 'map'; id: string };
function ownTarget(link: string): OwnTarget | null {
  const path = link.replace(/[,!;:)]+$/, '').replace(/^(?:https:\/\/)?[^/?#]*/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  let m = /^\/group\/([a-z0-9]{6})$/i.exec(path);
  if (m) return { kind: 'group', code: m[1].toLowerCase() };
  m = /^\/g\/([A-Za-z0-9]{4,12})$/.exec(path);
  if (m) return { kind: 'game', code: m[1] };
  m = /^\/map\/([A-Za-z0-9._~-]{1,80})$/.exec(path);
  if (m) return { kind: 'map', id: m[1] };
  return null;
}

/* the first link in a text that makes a card: [start, end, target]. Ours by ownLink, a bare path, or this page's own
   address (the same site the viewer is on: a local or test server's links) */
const BARE = /(?:^|\s)(\/(?:group|g|map)\/[A-Za-z0-9._~-]+\/?)(?=$|[\s,!;:)])/g;
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function firstEmbed(text: string): [number, number, OwnTarget] | null {
  let best: [number, number, OwnTarget] | null = null;
  const origin = typeof location !== 'undefined' && /^https?:\/\/[^/]+$/.test(location.origin ?? '') ? location.origin : '';
  if (origin) {
    const m = new RegExp(`(?:^|\\s)(${escRe(origin)}(\\/(?:group|g|map)\\/[A-Za-z0-9._~-]+\\/?))(?=$|[\\s,!;:)])`).exec(text);
    const t = m ? ownTarget(m[2]) : null;
    if (m && t) {
      const a = m.index + m[0].length - m[1].length;
      best = [a, a + m[1].length, t];
    }
  }
  for (const [a, b] of linkSpans(text)) {
    if (best && a >= best[0]) break;
    const link = text.slice(a, b);
    const t = ownLink(link) ? ownTarget(link) : null;
    if (t) {
      best = [a, b, t];
      break;
    }
  }
  for (const m of text.matchAll(BARE)) {
    const a = (m.index ?? 0) + m[0].length - m[1].length;
    if (best && a >= best[0]) break;
    const t = ownTarget(m[1]);
    if (t) {
      best = [a, a + m[1].length, t];
      break;
    }
  }
  return best;
}

/* A chat line's text: our own group, game or map link as a card, the rest as usual (masked by the viewer's settings,
   lib/cleanText.ts; our own links are never masked) */
export function ChatText({ text }: { text: string }) {
  const hit = firstEmbed(text);
  if (!hit) return <Clean text={text} />;
  const [a, b, t] = hit;
  const rest = `${text.slice(0, a)} ${text.slice(b)}`.replace(/\s+/g, ' ').trim();
  return (
    <>
      {rest && <Clean text={rest} />}
      {t.kind === 'group' ? <GroupEmbed code={t.code} /> : t.kind === 'game' ? <GameEmbed code={t.code} /> : <MapEmbed id={t.id} />}
    </>
  );
}

/* opens one of our pages as its link would: a new tab from inside a game (so the game keeps going), here otherwise */
function openOurs(path: string) {
  if (isGamePath(location.pathname)) {
    if (isGamePath(path)) openGameTab(path);
    else window.open(path, '_blank', 'noopener');
  } else navigate(path);
}

function GroupEmbed({ code }: { code: string }) {
  const grp = useGroup();
  const [info, setInfo] = useState<Info | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    void groupInfo(code).then((i) => live && setInfo(i));
    return () => {
      live = false;
    };
  }, [code]);
  const mine = grp.code === code || !!info?.member;
  const join = async () => {
    if (!info) return;
    if (info.locked) {
      window.open(`/group/${code}`, '_blank', 'noopener');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      await joinGroup(code);
      setInfo(await groupInfo(code, true));
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  if (info === undefined) return <span className="gembed loading" data-testid="group-embed">Group link</span>;
  if (info === null) return <span className="gembed gone" data-testid="group-embed">This group is gone</span>;
  return (
    <span className="gembed" data-testid="group-embed" onMouseDown={(e) => e.preventDefault()} title={err || undefined}>
      <IconUsers size={15} />
      <span className="gembed-text">
        <b>{info.name}</b>
        <span className="gembed-size">{info.plays ? `${info.plays}${info.live ? ', playing now' : ''} · ` : ''}{info.size} of {info.max}{info.locked ? ' · password' : ''}</span>
      </span>
      {mine ? (
        <a className="btn sm ghost" href={`/group/${code}`} target="_blank" rel="noreferrer">Open</a>
      ) : info.removed ? (
        <span className="gembed-note">Removed</span>
      ) : (
        <button type="button" className="btn sm primary" data-testid="group-embed-join" disabled={busy || !!info.full} onClick={join}>{info.full ? 'Full' : 'Join'}</button>
      )}
      {err && <span className="gembed-err">{err}</span>}
    </span>
  );
}

/* a custom game's link: what the Games list says about it (only games their host listed), or "Private game" */
interface Listed {
  code?: string | null;
  custom?: boolean;
  name?: string;
  map?: string;
  mode?: string;
  humans?: number;
  teamSize?: number;
}
const MODE_WORD: Record<string, string> = { ctf: 'Capture the flag', nf: 'Neutral flag', egg: 'Eggball' };
const listedGame = (code: string) => once(`r:${code}`, () => api<{ rooms: Listed[] }>('/rooms').then((r) => r.rooms.find((x) => x.custom && x.code === code) ?? null, () => null));
function GameEmbed({ code }: { code: string }) {
  const [game, setGame] = useState<Listed | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void listedGame(code).then((g) => live && setGame(g));
    return () => void (live = false);
  }, [code]);
  const path = `/g/${code}`;
  if (game === undefined) return <span className="gembed loading" data-testid="game-embed">Game link</span>;
  const mode = game?.mode ? MODE_WORD[game.mode] ?? '' : '';
  return (
    <span className="gembed game" data-testid="game-embed" onMouseDown={(e) => e.preventDefault()}>
      <IconPlay size={15} />
      <span className="gembed-text">
        <b>{game ? game.name || 'Custom game' : 'Private game'}</b>
        {game && <span className="gembed-size">{[game.map, mode, `${game.humans ?? 0} playing`].filter(Boolean).join(' · ')}</span>}
      </span>
      <button type="button" className="btn sm primary" data-testid="game-embed-join" onClick={() => openOurs(path)}>Join</button>
    </span>
  );
}

/* a map's link: its picture and name */
const mapDef = (id: string) => once(`m:${id}`, () => api<{ map: MapDef }>(`/maps/${encodeURIComponent(id)}`).then((r) => r.map, () => null));
function MapEmbed({ id }: { id: string }) {
  const [def, setDef] = useState<MapDef | null | undefined>(() => builtinMapNow(id) ?? undefined);
  useEffect(() => {
    let live = true;
    /* (a built-in map alone, lib/builtinMap.ts; else a published one) */
    void loadBuiltinMap(id)
      .catch(() => null)
      .then((b) => b ?? mapDef(id))
      .then((d) => live && setDef(d));
    return () => void (live = false);
  }, [id]);
  const path = `/map/${id}`;
  if (def === undefined) return <span className="gembed loading" data-testid="map-embed">Map link</span>;
  if (def === null) return <Clean text={`tagballs.example${path}`} />;
  return (
    <span className="gembed map" data-testid="map-embed" role="link" tabIndex={0} onMouseDown={(e) => e.preventDefault()} onClick={() => openOurs(path)} onKeyDown={(e) => e.key === 'Enter' && openOurs(path)}>
      <span className="gembed-pic">
        <Suspense fallback={<IconMap size={15} />}>
          <MapPreview def={def} maxW={72} maxH={44} />
        </Suspense>
      </span>
      <span className="gembed-text">
        <b><Clean name text={def.name} /></b>
        <span className="gembed-size">Map{def.author ? <> by <Clean name text={def.author} /></> : null}</span>
      </span>
    </span>
  );
}
