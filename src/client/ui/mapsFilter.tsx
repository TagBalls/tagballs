import { useEffect, useMemo, useRef, useState } from 'react';
import type { MapSort } from '../lib/api';
import type { MapTab, SearchCounts } from '../lib/useMapSearch';
import { HAS, HAS_PANEL, SORT_DIRS, SORT_LABEL, chipLabel, clearFilters, filterTokens, getFilter, getFilters, hasText, removeToken, setFilter, toggleFilter } from '../../shared/mapSearch';
import { QUEUE_LABEL, type Queue } from '../../shared/maps';
import { TAGS, tagLabel } from '../../shared/mapTags';
import { CAPTURE_LIVE, FLAG_KIND_NAME } from '../../shared/captureLive';
import { IconSearch, IconX } from './icons';
import { matchTags, useTopTags } from './mapTags';

/* the tag being typed at the end of the box: '#fa' or 'tag:fa' (null: none) */
const typingTag = (q: string) => /(?:^|\s)(?:#|tag:)([a-z0-9-]*)$/i.exec(q)?.[1].toLowerCase() ?? null;

/* the search box of the page's head row: every place has it, so the row and the panel's top never move. Typing # or
   tag: suggests tags (the real ones with their counts, ui/mapTags.tsx; the editor's list after them); a pick writes
   #tag and a space. A tag still being typed isn't searched for (no "No maps match" at #po): it is once picked, ended
   with a space, Enter with nothing suggested, or on leaving the box */
const TYPING_RE = /(?:^|\s)(?:#|tag:)[a-z0-9-]*$/i;
export function MapsSearch({ q, onQuery }: { q: string; onQuery: (q: string) => void }) {
  const [text, setText] = useState(q);
  const sent = useRef(q);
  /* (the query changed outside the box: a chip, a place, Clear filters) */
  useEffect(() => {
    if (q !== sent.current) setText((sent.current = q));
  }, [q]);
  const send = (v: string, whole?: boolean) => {
    setText(v);
    const out = whole || typingTag(v) === null ? v : v.replace(TYPING_RE, '');
    if (out !== sent.current) onQuery((sent.current = out));
  };
  const [focus, setFocus] = useState(false);
  const [hi, setHi] = useState(0);
  const [shut, setShut] = useState('');
  const typed = focus && shut !== text ? typingTag(text) : null;
  const { tags } = useTopTags(typed !== null);
  const hints = useMemo(() => {
    if (typed === null) return [];
    const real = tags ?? [];
    const have = new Set(real.map(([t]) => t));
    return matchTags([...real, ...TAGS.filter(([t]) => !have.has(t)).map(([t]): [string, number] => [t, 0])], typed).slice(0, 6);
  }, [typed, tags]);
  const pick = (tag: string) => {
    send(`${text.replace(/(?:#|tag:)[a-z0-9-]*$/i, '')}#${tag} `);
    setHi(0);
  };
  return (
    <span className="mfl-search">
      <IconSearch size={17} />
      <input type="search" placeholder="Search maps or makers" value={text} onChange={(e) => { send(e.target.value); setHi(0); }} aria-label="Search maps" data-testid="maps-search"
        role="combobox" aria-expanded={hints.length > 0} aria-controls="maps-tag-hints" aria-autocomplete="list"
        onFocus={() => setFocus(true)} onBlur={() => { setFocus(false); send(text, true); }}
        onKeyDown={(e) => {
          if (!hints.length) {
            if (e.key === 'Enter') send(text, true);
            return;
          }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => (h + (e.key === 'ArrowDown' ? 1 : hints.length - 1)) % hints.length); }
          else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(hints[Math.min(hi, hints.length - 1)][0]); }
          else if (e.key === 'Escape') { e.preventDefault(); setShut(text); }
        }} />
      {hints.length > 0 && (
        <ul className="mfl-suggest" id="maps-tag-hints" role="listbox" aria-label="Tags" data-testid="maps-tag-hints">
          {hints.map(([t, n], i) => (
            <li key={t} role="option" aria-selected={i === hi}>
              <button type="button" tabIndex={-1} className={i === hi ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pick(t); }} data-tag={t}>
                #{tagLabel(t)}{n > 0 && <span className="tags-n">{n.toLocaleString()}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
import './mapsFilter.css';

export const MAIN_SORTS: [MapSort, string][] = [['trending', 'Popular'], ['hot', 'Hot'], ['new', 'New'], ['top', 'Top rated']];
const MAIN_SORT_SET = new Set<string>(MAIN_SORTS.map(([s]) => s));
/* the other orders, under Filter > More filters */
export const MORE_SORTS: MapSort[] = ['hotnew', 'plays', 'playsweek', 'likes', 'favs', 'updated', 'name', 'size', 'picks', 'rotation'];
/* the modes in the panel's first group; the rest are under More filters */
export const MAIN_MODES = ['ctf', 'nf', 'gravity', 'egg', 'mini'];
export const MORE_MODES = ['rally', 'race', 'knock', 'infect', 'trails', 'disc', 'hang'];
const SHOW: [MapTab, string][] = [['all', 'All maps'], ['builtin', 'Official'], ['community', 'Community'], ['imported', 'Imported'], ['favs', 'Favorites']];
const SHOW_LABEL: Partial<Record<MapTab, string>> = Object.fromEntries(SHOW);
const TAG_FILTERS = [...TAGS.map(([id]) => id), 'layers', 'hazards', 'contraptions', 'crates', 'tracks', 'bands', 'sand', 'ball-pit', 'water', 'nimble', 'map-art', 'abilities', 'hold-time'].filter((t, i, a) => a.indexOf(t) === i);
const SIZE_OPTS: [string, string][] = [['', 'Any'], ['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['huge', 'Huge']];
const RATING_OPTS: [string, string][] = [['', 'Any'], ['50', '50% liked'], ['70', '70% liked'], ['80', '80% liked'], ['90', '90% liked']];
const PLAYS_OPTS: [string, string][] = [['', 'Any'], ['1', '1+'], ['10', '10+'], ['50', '50+'], ['100', '100+'], ['500', '500+']];
const WITHIN_OPTS: [string, string][] = [['', 'Any time'], ['week', 'Past week'], ['month', 'Past month'], ['year', 'Past year']];
const SCOPES: [string, string][] = [['', 'Name and author'], ['name', 'Map name'], ['author', 'Author']];
const HELP = '"exact words"  ·  -leave out  ·  by:name  ·  mode:nf  ·  has:portal  ·  size:small  ·  rating:80  ·  plays:10  ·  made:week  ·  tag:fast or #fast';

/* (Capture the flag is one mode: its two kinds of map are Capture the flag and Neutral flag, shared/captureLive.ts) */
export const modeLabel = (k: string) => (CAPTURE_LIVE && (k === 'ctf' || k === 'nf') ? FLAG_KIND_NAME[k] : QUEUE_LABEL[k as Queue] ?? k);

const IconSliders = ({ size = 16 }: { size?: number }) => (
  <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2.2" /><circle cx="9" cy="17" r="2.2" />
  </svg>
);

export interface BrowseState {
  query: string;
  /* null: Popular (or Best match while there are words) */
  sort: MapSort | null;
  dir: 'asc' | 'desc' | null;
  mode: string | null;
  show: MapTab;
}

/* how many choices are on, for the Filter button's count */
export function activeCount(b: BrowseState) {
  return (b.mode ? 1 : 0) + (b.show !== 'all' ? 1 : 0) + (b.sort && !MAIN_SORT_SET.has(b.sort) && b.sort !== 'match' ? 1 : 0) + (getFilter(b.query, 'in') ? 1 : 0) + filterTokens(b.query).length;
}

export function MapsBrowseBar({ part, b, set, counts, signedIn, more, onMore, open, setOpen }: {
  part: 'head' | 'below';
  b: BrowseState;
  set: (p: Partial<BrowseState>) => void;
  counts: SearchCounts | null;
  signedIn: boolean;
  /* More filters open (remembered by the page) */
  more: boolean;
  onMore: (open: boolean) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  /* a click outside (the panel and its button) or Esc closes the panel */
  useEffect(() => {
    if (!open || part !== 'below') return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !(e.target as Element).closest?.('[data-testid=maps-filter]') && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  const q = b.query;
  const n = activeCount(b);
  const sortNow = b.sort ?? 'trending';
  const select = (label: string, key: Parameters<typeof setFilter>[1], opts: [string, string][]) => {
    const v = getFilter(q, key);
    const all = v && !opts.some(([k]) => k === v) ? [...opts, [v, v] as [string, string]] : opts;
    return (
      <label className="mfl-field">
        <span>{label}</span>
        <select value={v} onChange={(e) => set({ query: setFilter(q, key, e.target.value) })}>
          {all.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
    );
  };
  const chip = (on: boolean, label: React.ReactNode, onClick: () => void, testId?: string, count?: number) => (
    <button type="button" className={`mfl-chip${on ? ' on' : ''}`} aria-pressed={on} onClick={onClick} data-testid={testId}>
      {label}
      {count !== undefined && <span className="mfl-n">{count}</span>}
    </button>
  );
  const modeChips = (keys: string[]) =>
    keys.filter((k) => !counts || counts.modes[k as keyof SearchCounts['modes']] > 0 || b.mode === k).map((k) => chip(b.mode === k, modeLabel(k), () => set({ mode: b.mode === k ? null : k }), `maps-mode-${k}`, counts?.modes[k as keyof SearchCounts['modes']]));
  const hasOn = new Set(getFilters(q, 'has').map((h) => HAS[h] ?? h));
  const tagOn = new Set(getFilters(q, 'tag'));
  const moreModes = modeChips(MORE_MODES);
  const dirs = SORT_DIRS[sortNow];

  /* the chips under the box: every choice that's on */
  const chips: { key: string; label: string; off: () => void }[] = [];
  if (b.mode) chips.push({ key: 'mode', label: modeLabel(b.mode), off: () => set({ mode: null }) });
  if (b.show !== 'all') chips.push({ key: 'show', label: SHOW_LABEL[b.show] ?? b.show, off: () => set({ show: 'all' }) });
  /* (an order from the row above the grid shows there; one from More filters shows as a chip) */
  if (b.sort && !MAIN_SORT_SET.has(b.sort) && b.sort !== 'match') chips.push({ key: 'sort', label: SORT_LABEL[b.sort] ?? b.sort, off: () => set({ sort: null, dir: null }) });
  /* (in: isn't one of filterTokens: the search box's own scope) */
  const scope = getFilter(q, 'in');
  if (scope) chips.push({ key: 'in', label: scope === 'author' ? 'Authors only' : 'Names only', off: () => set({ query: setFilter(q, 'in', '') }) });
  for (const t of filterTokens(q)) chips.push({ key: t.raw, label: chipLabel(t), off: () => set({ query: removeToken(q, t.raw) }) });

  if (part === 'head') return (
      <>
        {/* the order: one click, the picked one filled (Best match while there are words and no pick) */}
        <div className="seg mfl-sorts" role="tablist" aria-label="Order" data-testid="maps-sorts">
          {MAIN_SORTS.map(([s, l]) => {
            const on = b.sort === s || (b.sort === null && s === 'trending' && !hasText(q));
            return <button key={s} type="button" role="tab" aria-selected={on} className={on ? 'on' : ''} onClick={() => set({ sort: s === 'trending' ? null : s, dir: null })} data-testid={`maps-sort-${s}`}>{l}</button>;
          })}
        </div>
        <button type="button" className={`btn mfl-btn${open ? ' on' : ''}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)} data-testid="maps-filter">
          <IconSliders />
          Filter
          {n > 0 && <span className="mfl-count">{n}</span>}
        </button>
      </>
  );
  if (!open && !chips.length) return null;
  return (
    <div className="mfl" ref={box}>
      {open && (
        <div className="panel mfl-panel" role="dialog" aria-label="Filter maps" data-testid="maps-filter-panel">
          <div className="mfl-group">
            <span className="mfl-label">Mode</span>
            <div className="mfl-chips">
              {chip(!b.mode, 'Any', () => set({ mode: null }), 'maps-mode-any')}
              {modeChips(MAIN_MODES)}
            </div>
          </div>
          <div className="mfl-group">
            <span className="mfl-label">Show</span>
            <div className="mfl-chips">
              {SHOW.filter(([k]) => k !== 'favs' || signedIn || b.show === 'favs').map(([k, l]) => chip(b.show === k, l, () => set({ show: k }), `maps-show-${k}`, k === 'all' || k === 'favs' ? undefined : counts?.tabs[k]))}
            </div>
          </div>
          <button type="button" className="mfl-more-btn" aria-expanded={more} onClick={() => onMore(!more)} data-testid="maps-more-filters">
            More filters
            <span className="mfl-caret" aria-hidden="true">{more ? '−' : '+'}</span>
          </button>
          {more && (
            <div className="mfl-more">
              <div className="mfl-grid">
                <label className="mfl-field">
                  <span>Order by</span>
                  <select value={MORE_SORTS.includes(sortNow) ? sortNow : ''} onChange={(e) => set({ sort: (e.target.value || null) as MapSort | null, dir: null })} data-testid="maps-more-sort">
                    <option value="">{MAIN_SORTS.find(([s]) => s === sortNow)?.[1] ?? 'Popular'}</option>
                    {MORE_SORTS.map((s) => <option key={s} value={s}>{SORT_LABEL[s] ?? s}</option>)}
                  </select>
                </label>
                {dirs && (
                  <label className="mfl-field">
                    <span>Direction</span>
                    <select value={b.dir ?? dirs.def} onChange={(e) => set({ dir: e.target.value === dirs.def ? null : (e.target.value as 'asc' | 'desc') })}>
                      <option value={dirs.def}>{dirs[dirs.def]}</option>
                      <option value={dirs.def === 'asc' ? 'desc' : 'asc'}>{dirs[dirs.def === 'asc' ? 'desc' : 'asc']}</option>
                    </select>
                  </label>
                )}
                {select('Search in', 'in', SCOPES)}
                {select('Size', 'size', SIZE_OPTS)}
                {select('Rating', 'rating', RATING_OPTS)}
                {select('Plays', 'plays', PLAYS_OPTS)}
                {select('Made', 'made', WITHIN_OPTS)}
              </div>
              {moreModes.length > 0 && (
                <div className="mfl-group">
                  <span className="mfl-label">Other modes</span>
                  <div className="mfl-chips">{moreModes}</div>
                </div>
              )}
              <div className="mfl-group">
                <span className="mfl-label">Has</span>
                <div className="mfl-chips">
                  {HAS_PANEL.map(([k, l]) => chip(hasOn.has(HAS[k]), l, () => set({ query: toggleFilter(q, 'has', k) })))}
                </div>
              </div>
              <div className="mfl-group">
                <span className="mfl-label">Tags</span>
                <div className="mfl-chips">
                  {TAG_FILTERS.map((k) => chip(tagOn.has(k), tagLabel(k), () => set({ query: toggleFilter(q, 'tag', k) })))}
                </div>
              </div>
              <p className="mfl-help">Search box shortcuts: <code>{HELP}</code></p>
            </div>
          )}
          <div className="mfl-foot">
            {n > 0 && <button type="button" className="btn ghost sm" onClick={() => set({ query: clearFilters(setFilter(q, 'in', '')), mode: null, show: 'all', sort: null, dir: null })}>Clear all</button>}
            <button type="button" className="btn sm primary" onClick={() => setOpen(false)} data-testid="maps-filter-done">Done</button>
          </div>
        </div>
      )}
      {chips.length > 0 && (
        <div className="mfl-on" aria-label="Filters on" data-testid="maps-chips">
          {chips.map((c) => (
            <button key={c.key} type="button" className="mfl-on-chip" aria-label={`Remove ${c.label}`} onClick={c.off}>
              {c.label}
              <IconX size={13} />
            </button>
          ))}
          {chips.length > 1 && <button type="button" className="mfl-clear" onClick={() => set({ query: clearFilters(setFilter(q, 'in', '')), mode: null, show: 'all', sort: null, dir: null })}>Clear all</button>}
        </div>
      )}
    </div>
  );
}
