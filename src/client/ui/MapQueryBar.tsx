/* The map search bar of the Maps page and the lobby's map browser: the search box with where it looks (all, map name,
   author), an Advanced panel, the sort menu and its direction, and the active filters as chips. The panel writes the
   same operators people can type (shared/mapSearch.ts), so the box, the panel and the chips are one query. */
import type { MapSort } from '../lib/api';
import {
  hasText,
} from '../../shared/mapSearch';
import './mapQuery.css';

/* the sort the page uses: what was picked, else best match while there are words, else hot */
export function effectiveSort(picked: MapSort | null, query: string): MapSort {
  const text = hasText(query);
  if (picked === 'match' && !text) return 'trending';
  return picked ?? (text ? 'match' : 'trending');
}

