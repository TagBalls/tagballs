/* Invite to group is offered (ui/groupInvite.tsx): never to a guest (no account to invite) or from one (the server needs
   a sign-in), never to yourself or to someone already in your group. Pure, for scripts/group-invite-ingame-test.ts. */
import type { GroupView } from '../../shared/groups';

const same = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export function inviteOffered(me: { name: string } | null | undefined, user: string | undefined, view: Pick<GroupView, 'members'> | null): boolean {
  if (!me || !user || same(me.name, user)) return false;
  return !view?.members.some((m) => same(m.user, user));
}
