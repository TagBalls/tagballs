import { PER, pageOf, parsePage } from '../shared/paging';

const BOARD_PER = PER.board;
export interface At { limit: number; offset: number }
/* the old answer: the top 50 */
export const TOP50: At = { limit: 50, offset: 0 };
export const limitSql = (at: At = TOP50) => `LIMIT ${Math.max(1, Math.floor(at.limit) || 1)} OFFSET ${Math.max(0, Math.floor(at.offset) || 0)}`;

/* ?page= when asked for, else null (the old top-N answer) */
export const askedPage = (p: URLSearchParams): number | null => (p.has('page') ? parsePage(p.get('page')) : null);

type Counted = { total_n?: number };
const strip = <T extends Counted>(r: T): Omit<T, 'total_n'> => {
  const { total_n: _t, ...rest } = r;
  return rest;
};

/* One page of a board: `run` reads `at` rows with their total in `total_n`. A page past the end shows the last page. */
export function boardPage<T extends Counted>(run: (at: At) => T[], page: number, per: number = BOARD_PER) {
  let rows = run({ limit: per, offset: (Math.max(1, page) - 1) * per });
  let total = rows.length ? Number(rows[0].total_n ?? rows.length) : 0;
  if (!rows.length && page > 1) {
    const first = run({ limit: 1, offset: 0 });
    total = first.length ? Number(first[0].total_n ?? 1) : 0;
    if (total) rows = run({ limit: per, offset: pageOf(total, page, per).from });
  }
  const info = pageOf(total, page, per);
  return { rows: rows.map(strip), total: info.total, page: info.page, pages: info.pages, per: info.per, from: info.from };
}

/* the paged answer without the slice start */
export const pagedJson = <R>(p: { rows: R[]; total: number; page: number; pages: number; per: number }) => ({ rows: p.rows, total: p.total, page: p.page, pages: p.pages, per: p.per });
