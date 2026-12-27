import { useState } from 'react';
import { groupAction, groupState, leaveGroup, makeGroup, useGroup } from '../lib/group';
import { useMe } from '../lib/me';
import { inviteOffered } from '../lib/inviteShown';

/* sends it, making the group first when you have none; null when sent, else the server's words */
async function inviteToGroup(user: string): Promise<string | null> {
  let made = false;
  try {
    if (!groupState().code) {
      await makeGroup({ open: false, auto: true });
      made = true;
    }
    await groupAction('invite', { name: user });
    return null;
  } catch (e) {
    if (made) await leaveGroup();
    return (e as Error).message || 'Could not invite.';
  }
}

export function InviteToGroupButton({ user, className = 'btn sm ghost', label = 'Invite to group' }: { user: string | undefined; className?: string; label?: string }) {
  const me = useMe();
  const grp = useGroup();
  const [st, setSt] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [err, setErr] = useState('');
  if (st === 'idle' && !inviteOffered(me, user, grp.view)) return null;
  return (
    <>
      <button
        type="button"
        className={className}
        data-testid="invite-group"
        disabled={st !== 'idle'}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          setErr('');
          setSt('sending');
          void inviteToGroup(user!).then((why) => {
            if (why) setErr(why);
            setSt(why ? 'idle' : 'sent');
          });
        }}
      >
        {st === 'sent' ? 'Invited' : label}
      </button>
      {err && <span className="invite-group-err" role="status" data-testid="invite-group-err">{err}</span>}
    </>
  );
}
