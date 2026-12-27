/* A clan's [TAG] before a member's name on the site's lists and profiles. Draws nothing, and asks
   nothing, while CLANS_ON is off: the lookup (ui/clanTagOf.tsx, lib/clans.ts) loads only while it is on. */
import { lazy, Suspense } from 'react';
import { CLANS_ON } from '../../shared/clansLive';

const load = () => import('./clanTagOf');
if (CLANS_ON) void load().catch(() => {});
const TagOf = lazy(() => load().then((m) => ({ default: m.ClanTagOf })));

/* `plain`: text only, for a name line that is itself a link (a list row) */
export function ClanTag({ name, plain }: { name: string | null | undefined; plain?: boolean }) {
  if (!CLANS_ON) return null;
  return <Suspense fallback={null}><TagOf name={name} plain={plain} /></Suspense>;
}
