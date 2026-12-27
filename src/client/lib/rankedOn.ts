/* Is ranked on for this page (lib/rankedLine.ts re-exports it): alone so the site's shell (App.tsx) can ask without
   loading the line's code, which it loads after the first paint (RankedMount). Tests force it with
   globalThis.__TB_RANKED = true, development builds also with localStorage tb:ranked = '1'. */
import { RANKED_LIVE } from '../../shared/ranked';

const g = globalThis as { __TB_RANKED?: boolean };
export function rankedOn(): boolean {
  if (g.__TB_RANKED !== undefined) return g.__TB_RANKED;
  if (RANKED_LIVE) return true;
  try {
    return !!import.meta.env?.DEV && localStorage.getItem('tb:ranked') === '1';
  } catch {
    return false;
  }
}
