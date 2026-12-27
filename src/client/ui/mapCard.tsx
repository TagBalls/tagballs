import type { ReactNode } from 'react';
import type { MapDef } from '../../shared/map';
import { MODE_LABEL } from '../../shared/mapModes';
import { CAPTURE_LIVE, flagKind } from '../../shared/captureLive';
import { MINI_NAMES } from '../../shared/minis/names';
import { isRemovedBuiltin } from '../../shared/removedMaps';
import type { MapEntry } from '../lib/api';
import { mapCredit, sizeWord } from '../lib/mapInfo';
import { MapPreview } from './MapPreview';
import { Link } from './bits';
import { IconPlay } from './icons';
import { MapTagChips } from './mapTags';
import { badgesOf, capMarks, cardStats, playsLine, type MapListStats, type Stat } from '../../shared/mapStats';
import { fmtClear } from '../../shared/mapPin';
import { t as ts } from '../../i18n/t/site';
import './mapCard.css';

/* what a card from the server may carry beyond the map (server/mapSearch.ts) */
/* makerClear: a course's clear line (server/clearFirst.ts maker_label): its maker's time in ticks, or null for none yet */
export type CardMap = MapEntry & MapListStats & { queues?: string[]; hidden?: boolean; week?: number; makerClear?: number | null };

/* the mode in a word or two: "CTF" or "NF" (Capture the flag's kinds, shared/captureLive.ts), "Gravity", a
   mini-game's name */
export function modeWord(m: Pick<MapDef, 'mode' | 'mini' | 'gravity'>): string {
  /* (by name only, shared/minis/names.ts: a card loads none of the mini-games) */
  const mini = m.mode === 'mini' && m.mini ? MINI_NAMES[m.mini] : undefined;
  if (mini) return mini;
  if (m.mode === 'mini') return 'Mini-game';
  if (m.gravity) return 'Gravity';
  if (CAPTURE_LIVE) {
    const k = flagKind(m.mode);
    if (k) return k;
  }
  return MODE_LABEL[m.mode] ?? 'Capture the flag';
}

/* the maker: the original author of an import, a player's name, else the team */
export function makerOf(m: Pick<MapEntry, 'id' | 'author' | 'source' | 'builtin'>): string {
  return mapCredit(m).by || (m.builtin ? 'TagBalls' : m.author);
}

/* the status mark: Hidden (staff only see those) > In rotation > none */
function statusOf(m: CardMap): { label: string; cls: string } | null {
  if (m.hidden) return { label: isRemovedBuiltin(m.id) ? 'Archived' : 'Hidden', cls: 'red' };
  if (m.queues?.length) return { label: 'In rotation', cls: 'green' };
  return null;
}
export const BADGE_CLS = { top: 'gold', hot: 'mc-orange', pop: 'mc-purple', new: 'blue' } as const;
/* a card's marks, two at most: its status, then its badges best first */
function marksOf(m: CardMap, now = Date.now()): { label: string; cls: string; why?: string }[] {
  return capMarks<{ label: string; cls: string; why?: string }>(statusOf(m), badgesOf(m, now).map((b) => ({ label: b.label, cls: BADGE_CLS[b.key], why: b.why })));
}

/* a list's numbers: each with its icon and words (a bare number gets its word for screen readers), the exact number
   and what it means on hover */
function StatLine({ stats, className = 'mc-stats' }: { stats: Stat[]; className?: string }) {
  return (
    <span className={className} data-testid="map-stats">
      {stats.map((s, i) => {
        return (
          <span key={i} className={`mc-stat mc-i-${s.icon}${s.muted ? ' muted' : ''}`} title={s.full}>
            {s.text}
            {s.sr && <span className="mc-sr">{s.sr}</span>}
          </span>
        );
      })}
    </span>
  );
}

export function MapCard({ m, onPlay, busy, playsWeek, plays: playsAs, sort, rotation = true, tick, onTick, cover, keep, onTag, tagOn, menu }: {
  m: CardMap;
  /* the picture fills its box, framed on the map's start (Home's big cards; ui/MapPreview.tsx cover) */
  cover?: { w: number; h: number };
  /* Play on hover (left out: no Play button) */
  onPlay?: () => void;
  busy?: boolean;
  /* the facts line counts this week's plays */
  playsWeek?: boolean;
  /* or these plays, with what they are (Home: " in 30 days"; shared/homeMaps.ts HOME_MAP_PLAYS) */
  plays?: { n: number; tail: string };
  /* the list's order (lib/api.ts MapSort): the numbers line shows what it sorts by */
  sort?: string | null;
  /* false: leave out "In rotation" (the Play tab, where every map is) */
  rotation?: boolean;
  /* select mode: its number in the picked order (0: not picked) */
  tick?: number;
  onTick?: () => void;
  /* keep its picture once drawn (ui/MapPreview.tsx keep: the Maps page) */
  keep?: boolean;
  /* its tags as chips that filter the list by one (the Maps page), and the ones the list is filtered by now */
  onTag?: (t: string) => void;
  tagOn?: Set<string>;
  /* a ⋯ menu over the picture, top right (the Maps page: ui/mapDelete.tsx MapCardMenu); not while selecting */
  menu?: ReactNode;
}) {
  const href = `/map/${encodeURIComponent(m.id)}`;
  const marks = marksOf(rotation ? m : { ...m, queues: undefined });
  /* Home's row says which plays it counts; a list shows what it sorts by */
  const stats = playsAs ? playsLine(playsAs.n, playsAs.tail, m.favs ?? 0) : cardStats(sort ?? (playsWeek ? 'playsweek' : null), m);
  const selecting = tick !== undefined;
  return (
    <li className={`mc${tick ? ' ticked' : ''}`} data-testid="map-card">
      {selecting && <button type="button" className="mc-select" aria-pressed={!!tick} aria-label={`${tick ? 'Unselect' : 'Select'} ${m.name}`} onClick={onTick} />}
      <div className="mc-art">
        <Link to={href} className="mc-art-link" aria-label={`${m.name}: map page`} tabIndex={-1}>
          <MapPreview def={m as MapDef} maxW={300} maxH={140} cover={cover} keep={keep} />
        </Link>
        {marks.length > 0 && (
          <span className="mc-marks">
            {marks.map((k) => <span key={k.label} className={`pill ${k.cls} mc-mark`} data-testid="map-mark" title={k.why}>{k.label}</span>)}
          </span>
        )}
        {selecting && <span className={`map-tick mc-tick${tick ? ' on' : ''}`} aria-hidden="true">{tick || ''}</span>}
        {menu && !selecting && menu}
        {onPlay && !selecting && (
          <button type="button" className="btn primary sm mc-play" disabled={busy} onClick={onPlay} aria-label={`Play ${m.name}`}>
            <IconPlay size={14} />Play
          </button>
        )}
      </div>
      <div className="mc-body">
        <Link to={href} className="mc-name" title={m.name}>{m.name}</Link>
        <span className="mc-by">by {makerOf(m)}</span>
        <span className="mc-facts">{modeWord(m)}{m.tiles?.length ? ` · ${sizeWord(m)}` : ''}{m.makerClear !== undefined && <span data-testid="card-clear"> · {m.makerClear === null ? ts('site.mapPage.notCleared') : ts('site.mapPage.clearedIn', { t: fmtClear(m.makerClear) })}</span>}</span>
        <StatLine stats={stats} />
        {onTag && <MapTagChips def={m as MapDef} tags={(m as { allTags?: string[] }).allTags} max={3} onTag={onTag} on={tagOn} card />}
      </div>
    </li>
  );
}
