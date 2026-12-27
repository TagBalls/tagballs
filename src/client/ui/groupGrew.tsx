/* A group game running in this tab (shared/hostedDefaultLive.ts: the Sandbox opened from the group's
   Start while you were alone): once someone else is in the group, say who, with Back to lobby, where Start opens a
   room on our servers for everyone. The group's poll keeps running meanwhile (lib/group.ts, every 10 s here). */
import { useGroup } from '../lib/group';
import { Link } from './bits';
import { IconUsers } from './icons';
import './groupGrew.css';

export function GroupGrew({ code }: { code: string | null }) {
  const g = useGroup();
  const view = code && g.code === code ? g.view : null;
  if (!view || view.members.length < 2) return null;
  const others = view.members.filter((m) => m.id !== view.you);
  const who = others.length === 1 ? `${others[0].name} joined your group` : `${others.length} others are in your group`;
  return (
    <div className="group-grew" role="status" data-testid="group-grew">
      <IconUsers size={15} />
      <span>{who}</span>
      <Link to={`/group/${view.code}`} className="btn sm primary">Back to lobby</Link>
    </div>
  );
}
