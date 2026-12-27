/* Map tags as chips (shared/mapTags.ts): the map's own tags first (the author's, then #words from its name and
   description), then the auto ones, dimmer. On the Maps page a chip adds that tag to the search (onTag); elsewhere it
   links to /maps?tag=x. Also: the tags with their counts (GET /api/maps/tags, asked once and kept 5 min: the Tags place
   and the search box's # suggestions), the Tags place itself, and a name or description with its #words as links. */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { MapDef } from '../../shared/map';
import { hashTag, mapTags, ownTags, tagLabel, textTags } from '../../shared/mapTags';
import { api } from '../lib/api';
import { plainClick } from '../lib/navClick';
import { t as tr } from '../../i18n/t/site';
import { Link } from './bits';
import { IconFloors, floorsLabel, floorsOf, floorsTip } from './floors';
import './mapTags.css';

/* the tags a row of chips shows, in order (a layered map's floor count first, so a card's one row always shows it); a
   card's badges skip what a chip already says (pages/Maps.tsx);
   card: the auto tags a card's facts line already says (mode, gravity or top-down, size) go last */
const GENERIC = new Set(['ctf', 'nf', 'rally', 'egg', 'race', 'hang', 'infect', 'trails', 'disc', 'mini', 'knock', 'gravity', 'top-down', 'small', 'medium', 'large', 'huge']);
export function shownTags(def: MapDef, tags?: string[], max?: number, card?: boolean) {
  const tagsAll = tags ?? mapTags(def);
  const own = new Set(ownTags(def));
  const rank = (t: string) => (own.has(t) ? 0 : t === 'layers' ? 1 : card && GENERIC.has(t) ? 3 : 2);
  const all = tagsAll.map((t, i) => [t, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([t]) => t);
  return { all, shown: max ? all.slice(0, max) : all };
}

/* `tags`: every tag, when the server worked them out (a list card's capped preview isn't the whole map) */
export function MapTagChips({ def, tags, max, onTag, on, card }: { def: MapDef; tags?: string[]; max?: number; onTag?: (t: string) => void; on?: Set<string>; card?: boolean }) {
  const own = useMemo(() => new Set(ownTags(def)), [def]);
  const { all, shown } = useMemo(() => shownTags(def, tags, max, card), [def, tags, max, card]);
  if (!shown.length) return null;
  /* the Layers tag says how many floors, with a stack icon, and its hover names them (ui/floors.tsx) */
  const fl = all.includes('layers') ? floorsOf(def) : null;
  return (
    <div className="mtag-row" aria-label="Tags" data-testid="map-tags">
      {shown.map((t) => {
        const cls = `mtag${own.has(t) ? ' own' : ''}${on?.has(t) ? ' on' : ''}${t === 'layers' && fl ? ' mtag-floors' : ''}`;
        const floors = t === 'layers' && fl;
        const label = floors ? <><IconFloors n={fl.kinds.length} size={15} />{floorsLabel(fl)}</> : tagLabel(t);
        const title = floors ? `${floorsTip(fl)} Maps tagged ${tagLabel(t)}.` : `Maps tagged ${tagLabel(t)}`;
        return onTag
          ? <button key={t} type="button" className={cls} aria-pressed={!!on?.has(t)} title={title} onClick={() => onTag(t)}>{label}</button>
          : <Link key={t} to={`/maps?tag=${encodeURIComponent(t)}`} className={cls} title={title}>{label}</Link>;
      })}
      {max && all.length > max && <span className="mtag-more" title={all.slice(max).map(tagLabel).join(', ')}>+{all.length - max}</span>}
    </div>
  );
}

/* a map's name or description with its #words as links to the maps with that tag (only the ones that are its tags:
   shared/mapTags.ts textTags); the rest is plain text */
export function HashText({ def, text }: { def: Pick<MapDef, 'name' | 'description' | 'tags'>; text: string }) {
  const mine = useMemo(() => new Set(textTags(def)), [def]);
  if (!mine.size || !text.includes('#')) return <>{text}</>;
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(/(^|[\s(\[,;])#([\p{L}\p{N}_-]+)/gu)) {
    const tag = hashTag(m[2]);
    if (!tag || !mine.has(tag)) continue;
    const start = m.index! + m[1].length;
    out.push(text.slice(at, start));
    out.push(<Link key={start} to={`/maps?tag=${encodeURIComponent(tag)}`} className="mtag-inline" title={`Maps tagged ${tagLabel(tag)}`}>#{m[2]}</Link>);
    at = start + 1 + m[2].length;
  }
  out.push(text.slice(at));
  return <>{out}</>;
}

/* the tags with their counts: one request when first needed, kept 5 min (the server keeps it as long at the edge) */
let topCache: { at: number; v: [string, number][] } | null = null;
let topAsk: Promise<[string, number][]> | null = null;
const topTagsNow = () => (topCache && Date.now() - topCache.at < 300_000 ? topCache.v : null);
function loadTopTags(): Promise<[string, number][]> {
  const kept = topTagsNow();
  if (kept) return Promise.resolve(kept);
  return (topAsk ??= api<{ tags: [string, number][] }>('/maps/tags').then(
    (r) => {
      topCache = { at: Date.now(), v: r.tags };
      topAsk = null;
      return r.tags;
    },
    (e) => {
      topAsk = null;
      throw e;
    },
  ));
}
export function useTopTags(on = true) {
  const [tags, setTags] = useState<[string, number][] | null>(topTagsNow);
  const [err, setErr] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on || tags) return;
    let live = true;
    loadTopTags().then((v) => live && setTags(v), () => live && setErr(true));
    return () => void (live = false);
  }, [on, n]); // eslint-disable-line react-hooks/exhaustive-deps
  return { tags, err, retry: () => { setErr(false); setN((x) => x + 1); } };
}
/* tags matching what's typed: the start of the tag or its label first, then anywhere in it */
export function matchTags(tags: [string, number][], typed: string): [string, number][] {
  const q = typed.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-');
  if (!q) return tags;
  const lab = (t: string) => tagLabel(t).toLowerCase().replace(/\s+/g, '-');
  const starts = tags.filter(([t]) => t.startsWith(q) || lab(t).startsWith(q));
  return [...starts, ...tags.filter((e) => !starts.includes(e) && (e[0].includes(q) || lab(e[0]).includes(q)))];
}

export const IconHash = ({ size = 15 }: { size?: number }) => (
  <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
    <path d="M9 4 7 20M17 4l-2 16M4 9h16M3 15h16" />
  </svg>
);

/* the Maps page's Tags place: every tag on at least 3 public maps with its count, most used first, a box to find one;
   each opens All maps with that tag (onTag) */
export function TagsPlace({ onTag }: { onTag: (t: string) => void }) {
  const { tags, err, retry } = useTopTags();
  const [find, setFind] = useState('');
  const shown = useMemo(() => (tags ? matchTags(tags, find) : null), [tags, find]);
  return (
    <section className="tags-place" data-testid="maps-tags-place">
      <span className="mfl-search tags-find">
        <IconHash size={16} />
        <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={tr('site.maps.tagsFind')} aria-label={tr('site.maps.tagsFind')} data-testid="maps-tags-find" />
      </span>
      {err ? (
        <div className="panel maps-empty"><span>{tr('site.maps.error')}</span><button type="button" className="btn sm" onClick={retry}>{tr('site.maps.retry')}</button></div>
      ) : !shown ? (
        <ul className="tags-list" aria-busy="true">{Array.from({ length: 12 }, (_, i) => <li key={i} className="skel tags-skel" />)}</ul>
      ) : !shown.length ? (
        <div className="panel maps-empty" data-testid="maps-tags-none"><span>{tr('site.maps.tagsNone')}</span></div>
      ) : (
        <ul className="tags-list">
          {shown.map(([t, n]) => (
            <li key={t}>
              <a href={`/maps?tag=${encodeURIComponent(t)}&sort=plays`} className="tags-item" data-testid="maps-tag" data-tag={t}
                onClick={(e) => { if (!plainClick(e)) return; e.preventDefault(); onTag(t); }}>
                <span className="tags-name">#{tagLabel(t)}</span>
                <span className="tags-n">{n.toLocaleString()}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
