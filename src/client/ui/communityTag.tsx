/* A community's marks on the site: the [TAG] in a member's name line on lists and profiles (part
   of the line itself, never a floating label), and the emblem (a team color and one flair). The tag draws nothing,
   and asks nothing, while COMMUNITIES_ON is off. Styles: pages/communities.css (the tag's few lines are here inline
   so a list that shows it needs no page stylesheet), and no words of its own, so a list page that shows it carries no
   other area's English. */
import { lazy, Suspense } from 'react';
import { COMMUNITIES_ON } from '../../shared/communitiesLive';
import { CLANS_ON } from '../../shared/clansLive';
import { Flair } from './bits';
import type { Emblem as EmblemT } from '../../shared/communities';

/* the tag itself and its lookup (ui/communityTagOf.tsx, lib/communities.ts) load only while COMMUNITIES_ON is on, from
   the first import of this file, so a list page carries none of it while the switch is off */
const load = () => import('./communityTagOf');
if (COMMUNITIES_ON) void load().catch(() => {});
const TagOf = lazy(() => load().then((m) => ({ default: m.TagOf })));

/* `plain`: text only, for a name line that is itself a link (a list row). While Clans are on a name line carries one
   tag, the clan's, before the name: the community is named in the profile's Member of block
   instead (ui/profileGroups.tsx), so a profile never shows two tags */
export function CommunityTag({ name, plain }: { name: string | null | undefined; plain?: boolean }) {
  if (!COMMUNITIES_ON || CLANS_ON) return null;
  return <Suspense fallback={null}><TagOf name={name} plain={plain} /></Suspense>;
}

/* the emblem: a disc in the community's color with its flair in the middle (or its tag's first letter) */
export function Emblem({ e, tag, size = 40 }: { e: EmblemT; tag: string; size?: number }) {
  return (
    <span className="cm-emblem" style={{ width: size, height: size, background: `radial-gradient(circle at 35% 30%, ${e.color}, color-mix(in srgb, ${e.color} 55%, #000) 80%)` }} aria-hidden>
      {e.flair ? <Flair id={e.flair} size={Math.round(size * 0.56)} still /> : <span className="cm-emblem-l" style={{ fontSize: Math.round(size * 0.42) }}>{tag.slice(0, 1)}</span>}
    </span>
  );
}
