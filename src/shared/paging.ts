/* Page math for every numbered list (ui/pager.tsx on the client, the paged endpoints on the server), so both count the
   same way. Pages are 1-based; a page past the end shows the last page, and an empty list still has page 1. */

export interface PageInfo {
  /* the page shown, 1..pages */
  page: number;
  pages: number;
  per: number;
  total: number;
  /* the slice: items [from, to) */
  from: number;
  to: number;
}

/* reads ?page= (anything odd is page 1) */
export function parsePage(v: string | null | undefined): number {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 1_000_000) : 1;
}

export function pageOf(total: number, page: number, per: number): PageInfo {
  const p = Math.max(1, Math.floor(per) || 1);
  const t = Math.max(0, Math.floor(total) || 0);
  const pages = Math.max(1, Math.ceil(t / p));
  const at = Math.min(pages, Math.max(1, Math.floor(page) || 1));
  const from = (at - 1) * p;
  return { page: at, pages, per: p, total: t, from, to: Math.min(t, from + p) };
}

/* the page buttons in a fixed number of slots (7, a phone 5), so the row keeps its width from page to page: every
   page when they fit; else the first and the last, this page with its neighbours (none in 5 slots), and a gap (…)
   where two or more pages are left out (a gap never stands for one page). 7 slots: 1 2 3 4 5 … 20, 1 … 9 10 11 … 20,
   1 … 16 17 18 19 20; 5 slots: 1 2 3 … 20, 1 … 10 … 20, 1 … 18 19 20. */
export function pageButtons(page: number, pages: number, slots = 7): (number | 'gap')[] {
  const n = Math.max(1, Math.floor(pages) || 1);
  if (n <= slots) return Array.from({ length: n }, (_, i) => i + 1);
  const side = Math.max(0, Math.floor((slots - 5) / 2));
  const at = Math.min(n, Math.max(1, Math.floor(page) || 1));
  const run = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  if (at <= side + 3) return [...run(1, 2 * side + 3), 'gap', n];
  if (at >= n - side - 2) return [1, 'gap', ...run(n - 2 * side - 2, n)];
  return [1, 'gap', ...run(at - side, at + side), 'gap', n];
}

export const PER = {
  /* map cards, list cards, clip cards: a 3- or 4-wide grid */
  cards: 24,
  /* small tiles: locker items, achievements, files */
  tiles: 48,
  rows: 25,
  /* people: friends, players, members */
  people: 40,
  /* ranked tables: leaderboards, records, standings */
  board: 50,
  /* inside a dropdown or popover (no page in the URL) */
  popover: 10,
} as const;
