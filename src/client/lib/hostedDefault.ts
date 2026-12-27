/* In this tab by default (shared/hostedDefaultLive.ts): where a group's Start goes when nobody else is in the group and
   the server would add nothing. null: a server room, as before. */
import { HOSTED_DEFAULT_ON } from '../../shared/hostedDefaultLive';
import type { GroupView } from '../../shared/groups';

/* the Sandbox's map choice for a group's map id (ui/SandboxPanel.tsx serverMapId, the other way) */
const sandboxChoice = (id: string) => (id.startsWith('u-') ? `pub:${id}` : id.startsWith('d-') ? `draft:${id}` : id);

type InTabWhy = 'sandbox';

export function inTabStart(view: GroupView, _signedIn?: boolean): { path: string; why: InTabWhy } | null {
  if (!HOSTED_DEFAULT_ON || view.mode !== 'private' || view.members.length !== 1) return null;
  const p = view.priv;
  const back = `group=${view.code}`;
  /* a sandbox records nothing anywhere */
  if (p.sandbox) return { path: `/sandbox?map=${encodeURIComponent(sandboxChoice(p.mapId))}&${back}`, why: 'sandbox' };
  return null;
}

