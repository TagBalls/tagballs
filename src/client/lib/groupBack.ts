import type { GroupView } from '../../shared/groups';

type BackTo = { kind: 'game'; path: string } | { kind: 'leader'; place: string; room: string } | { kind: 'page' };

export function backTarget(view: GroupView | null, room: string, touch: boolean, ranked = false): BackTo | null {
  if (!view || !room || ranked) return null;
  const me = view.members.find((m) => m.id === view.you);
  if (view.game) {
    if (me?.inGroupGame || pathRoom(view.game.join) === room || pathRoom(view.game.watch) === room) return null;
    return { kind: 'game', path: touch ? view.game.watch : view.game.join };
  }
  if (view.leader === view.you || view.lead?.here) return null;
  if (view.lead?.place && view.lead.room) return { kind: 'leader', place: view.lead.place, room: view.lead.room };
  return { kind: 'page' };
}

/* the room a group game's path names (/g/<code>, /h/<code>, /play?room=<id>, /watch?room=<id>) */
function pathRoom(path: string): string {
  const m = /^\/(?:g|h)\/([^/?#]+)/.exec(path) ?? /[?&]room=([^&#]+)/.exec(path);
  return m ? decodeURIComponent(m[1]) : '';
}
