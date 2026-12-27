/* Boostball's big moments in the browser (Play.tsx calls these): a goal explodes where the ball went in (rings and
 sparks in the scorer's colour; the 3D views stand each ring up as a blast through Renderer.onRing), the screen shakes
 and flashes the team's colour, and a banner says who scored and who set it up (the room's mode data: by, as). A ram
 pop (rules.ts bbDemo) gets a smaller burst and a line in the feed. Effects follow Settings > Reduce effects: no shake
 or flash, a still banner. Our own art. */
import './bbGoal.css';
import { PUCK_ID, teamName, type Team } from '../../../shared/constants';
import { COLORS, teamColor, type Renderer } from '../render';
import type { BallView, GameClient } from '../client';

type BbGoalData = { by?: number; as?: number };

export const isBoostball = (c: GameClient) => c.state.mode?.k === 'mini' && c.state.mode.id === 'boostball';

/* the explosion: three rings (white, the team's, gold) and sparks, at (x, y) */
export function goalBurst(r: Renderer, x: number, y: number, team: Team) {
  const c = teamColor(team);
  r.ring(x, y, 6.5, '#ffffff', 0.9, 0.45);
  r.ring(x, y, 4.5, c, 0.75, 0.35);
  r.ring(x, y, 2.8, COLORS.yellow, 0.55, 0.25);
  r.burst(x, y, c, 56, 15);
  r.burst(x, y, '#fff3b0', 40, 10);
  r.burst(x, y, '#ffffff', 22, 6);
}

/* the screen: a short shake of the game's canvases and a flash of the team's colour over them */
export function goalShake(host: HTMLElement | null, team: Team) {
  if (!host) return;
  host.classList.remove('bb-shake');
  void host.offsetWidth;
  host.classList.add('bb-shake');
  setTimeout(() => host.classList.remove('bb-shake'), 520);
  const f = document.createElement('div');
  f.className = 'bb-flash';
  f.style.setProperty('--bb-team', teamColor(team));
  host.appendChild(f);
  setTimeout(() => f.remove(), 700);
}

/* the banner: "<name> scored", the assist under it */
export function goalBanner(host: HTMLElement | null, title: string, sub: string, team: Team, still: boolean) {
  if (!host) return;
  host.querySelector('.bb-goal')?.remove();
  const el = document.createElement('div');
  el.className = `bb-goal${still ? ' still' : ''}`;
  el.style.setProperty('--bb-team', teamColor(team));
  const b = document.createElement('b');
  b.textContent = title;
  el.appendChild(b);
  if (sub) {
    const s = document.createElement('span');
    s.textContent = sub;
    el.appendChild(s);
  }
  host.appendChild(el);
  setTimeout(() => el.remove(), 2700);
}

/* a goal: everything above. id: the scorer from the event (0: an own goal or nobody); the room's data names the last
   toucher and the assist. */
export function boostballGoal(o: { client: GameClient; renderer: Renderer; host: HTMLElement | null; id: number; team: Team; at?: BallView; nameOf: (id: number) => string; reduce: boolean; boom?: () => void }) {
  const { client, renderer, team } = o;
  const at = o.at ?? client.ballOf(PUCK_ID)?.body.getPosition();
  if (at && !o.reduce) goalBurst(renderer, at.x, at.y, team);
  if (!o.reduce) {
    goalShake(o.host, team);
    o.boom?.();
  }
  const m = client.state.mode;
  const d = (m?.k === 'mini' ? m.data ?? {} : {}) as BbGoalData;
  let title = `${teamName(team)} scored`, sub = '';
  if (o.id) {
    title = `${o.nameOf(o.id)} scored`;
    if (d.as) sub = `Assist by ${o.nameOf(d.as)}`;
  } else if (d.by && client.teamOf(d.by) !== team) sub = `Own goal by ${o.nameOf(d.by)}`;
  goalBanner(o.host, title, sub, team, o.reduce);
}

/* a ram pop: a burst in the hitter's colour where the ball popped */
export function ramBurst(r: Renderer, x: number, y: number, team: Team) {
  const c = teamColor(team);
  r.ring(x, y, 2.6, '#ffffff', 0.45, 0.2);
  r.ring(x, y, 1.8, c, 0.4, 0.16);
  r.burst(x, y, c, 30, 9);
  r.burst(x, y, '#fff3b0', 16, 6);
}
