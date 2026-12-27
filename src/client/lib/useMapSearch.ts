/* One page of maps at a time from the server's search (GET /api/maps?limit=…, server/mapSearch.ts), for the Maps page
   and the lobby's map browser. `page` asks for that numbered page (the server's offset is (page-1)*limit); the
   answer's total makes the pager. Typing waits a moment before it asks; other changes ask at once. The last few answers
   are kept, so coming back (Back from a map) draws at once and refreshes in the background. */
import { useEffect, useRef, useState } from 'react';
import { api, type MapEntry, type MapSort } from './api';
import { useMe } from './me';
import { hasText } from '../../shared/mapSearch';

export type MapTab = 'all' | 'builtin' | 'imported' | 'community' | 'mine' | 'favs';
export interface SearchCounts {
  tabs: Record<MapTab, number>;
  modes: Record<'all' | 'ctf' | 'nf' | 'rally' | 'gravity' | 'egg' | 'race' | 'hang' | 'infect' | 'trails' | 'knock' | 'disc' | 'mini', number>;
}
interface MapSearchParams {
  q: string;
  sort: MapSort;
  dir?: 'asc' | 'desc' | null;
  filter?: MapTab;
  mode?: string | null;
  limit?: number;
  /* the numbered page, 1-based */
  page?: number;
  /* a discovery view (server/mapSearch.ts VIEWS): its own order and rule, so sort and dir aren't sent */
  view?: string | null;
}
interface Page { maps: MapEntry[]; total: number; next: string | null; counts: SearchCounts }

const cache = new Map<string, Page>();
const remember = (key: string, p: Page) => {
  cache.delete(key);
  cache.set(key, p);
  while (cache.size > 12) cache.delete(cache.keys().next().value as string);
};
const DEBOUNCE = 250;

export function useMapSearch(p: MapSearchParams, enabled = true) {
  const me = useMe();
  const who = me === undefined ? undefined : me?.id ?? 0;
  /* the words wait; everything else is at once */
  const [q, setQ] = useState(p.q);
  useEffect(() => {
    if (p.q === q) return;
    const t = setTimeout(() => setQ(p.q), p.q.trim() ? DEBOUNCE : 0);
    return () => clearTimeout(t);
  }, [p.q]);
  const qs = (cursor?: string | null) => {
    /* best match waits for the words it ranks by */
    const s = new URLSearchParams({ limit: String(p.limit ?? 24) });
    if (p.view) s.set('view', p.view);
    else s.set('sort', p.sort === 'match' && !hasText(q) ? 'hot' : p.sort);
    if (q.trim()) s.set('q', q.trim());
    if (p.dir && !p.view) s.set('dir', p.dir);
    if (p.filter && p.filter !== 'all') s.set('filter', p.filter);
    if (p.mode) s.set('mode', p.mode);
    if (cursor) s.set('cursor', cursor);
    else if (p.page && p.page > 1) s.set('cursor', String((p.page - 1) * (p.limit ?? 24)));
    return s.toString();
  };
  const key = `${who}|${qs()}`;
  const hit = cache.get(key);
  const [page, setPage] = useState<Page | null>(hit ?? null);
  const [loading, setLoading] = useState(!hit);
  const [err, setErr] = useState('');
  const seq = useRef(0);

  const load = () => {
    if (who === undefined || !enabled) return;
    const n = ++seq.current;
    const k = key;
    const c = cache.get(k);
    if (c) setPage(c);
    setLoading(true);
    api<Page>(`/maps?${qs()}`)
      .then((r) => {
        if (n !== seq.current) return;
        setPage(r);
        remember(k, r);
        setErr('');
      })
      .catch((e) => n === seq.current && (setErr((e as Error).message), setPage((pg) => pg ?? { maps: [], total: 0, next: null, counts: emptyCounts() })))
      .finally(() => n === seq.current && setLoading(false));
  };
  useEffect(load, [key, enabled]);

  /* votes and favorites change maps in place */
  const setMaps = (f: (ms: MapEntry[]) => MapEntry[]) =>
    setPage((pg) => {
      if (!pg) return pg;
      const next = { ...pg, maps: f(pg.maps) };
      remember(key, next);
      return next;
    });

  return {
    maps: page?.maps ?? null,
    total: page?.total ?? 0,
    counts: page?.counts ?? null,
    /* a new search is on its way (the old results stay up, dimmed) */
    loading: loading && !!page,
    setMaps,
    reload: load,
    err,
    setErr,
  };
}

const emptyCounts = (): SearchCounts => ({ tabs: { all: 0, builtin: 0, imported: 0, community: 0, mine: 0, favs: 0 }, modes: { all: 0, ctf: 0, nf: 0, rally: 0, gravity: 0, egg: 0, race: 0, hang: 0, infect: 0, trails: 0, knock: 0, disc: 0, mini: 0 } });
