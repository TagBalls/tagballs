/* Back to group in a game's HUD, beside the group chip (ui/groupChip.tsx GameGroupChip renders it; Play.tsx passes it
   in): only while you are not where the group is (lib/groupBack.ts), never in a ranked game. Its own file so the chip,
   which every page loads first, carries none of it. */
import { backToGroup, groupRoomNow, useGroup } from '../lib/group';
import { backTarget } from '../lib/groupBack';
import { isTouch } from '../lib/device';
import { navigate } from '../lib/router';

export function GroupBack({ ranked }: { ranked: boolean }) {
  const g = useGroup();
  const to = backTarget(g.view, groupRoomNow(), isTouch(), ranked);
  if (!to) return null;
  const go = () => {
    if (to.kind === 'game') return navigate(to.path);
    /* (the leader's copy through the page's door code: the leave question first where leaving asks, then the same fade;
       World decides, a refusal keeps you here) */
    if (to.kind === 'leader') return void import('../game/worldDoors').then((m) => (m.followLeader(to.place, to.room) === 'off' ? backToGroup() : undefined), () => backToGroup());
    backToGroup();
  };
  return (
    <button type="button" className="game-group-back" data-testid="group-back" data-to={to.kind} onMouseDown={(e) => e.preventDefault()} onClick={go}>
      Back to group
    </button>
  );
}
