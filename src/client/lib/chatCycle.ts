
/* the chat box's channels now: All and Team always, Group only in a group, a scrim team's own chat only with one */
type Channel = 'all' | 'team' | 'group' | 'squad';
export function channelOrder(inGroup: boolean, squad: boolean): Channel[] {
  return [...(inGroup ? ['all', 'team', 'group'] as const : ['all', 'team'] as const), ...(squad ? ['squad'] as const : [])];
}
/* the next one along (dir 1: Tab, -1: Shift+Tab), wrapping; one no longer there starts from the first */
export function cycle<T>(order: readonly T[], cur: T, dir: 1 | -1 = 1): T {
  if (!order.length) return cur;
  const i = order.indexOf(cur);
  if (i < 0) return order[0];
  return order[(i + dir + order.length) % order.length];
}

/* quick chat's views, 1 (your first layer) to `pages` (the rest): the one to open on, the remembered one kept in range */
export const quickViewOpen = (remembered: number | undefined, pages: number) => (remembered && remembered >= 1 && remembered <= pages ? Math.floor(remembered) : 1);
export const quickViewNext = (page: number, pages: number, dir: 1 | -1 = 1) => cycle(Array.from({ length: pages }, (_, i) => i + 1), page, dir);
/* a view's name: Quick chat, then More (More 2, More 3 when there are several) */
export const quickViewName = (page: number, pages: number) => (page <= 1 ? 'Quick chat' : pages > 2 ? `More ${page - 1}` : 'More');
