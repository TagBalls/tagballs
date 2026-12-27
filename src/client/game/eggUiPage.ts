/* Eggball's aids on the game page (eggUi.ts): sending a call for a pass, and what the renderer draws each frame (your
   aim line, your team's calls). Play.tsx calls these at its click, key and frame points; outside Eggball each returns
   at its first check. */
import { KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, TEAM_BLUE, TEAM_RED, TEAM_SPEC } from '../../shared/constants';
import { BF_ALIVE } from '../../shared/protocol';
import { goalZoneTeam } from '../../shared/map';
import { unit } from '../../shared/simData/eggball';
import type { BallView, GameClient } from './client';
import { AIM_LOW_GAP_MS, AimCache, CALL_SHOW_MS, CALL_TEXT, aimDir, aimUntil, canCall, type AimPath } from './eggUi';
import { aimLead, aimReach, type AimBall } from './eggAim';
import type { EggUiDraw } from './eggUiArt';
import { eggInHandSeen } from './eggPlay';
import { teamColor } from './render';
import { aimAngle, quantAim } from '../../shared/teamAim';

type Pos = { x: number; y: number };

const callable = (c: GameClient) => canCall(c.room?.mode, c.state.phase, c.state.egg, c.you, c.me?.team, (id) => c.teamOf(id));

/* the call button shows (touch) and a click calls: a teammate holds the egg in play */
export const callShows = (c: GameClient) => callable(c);

/* Call for a pass: a click anywhere (not holding the egg), the Call for pass key or the touch button. True when it was a
   call (so the click does nothing else), sent or held back by the limit. */
export function callForPass(c: GameClient) {
  if (!callable(c)) return false;
  /* (a guest in a public game: the room's own guest limit, once each 3 s) */
  const guestPublic = !c.me?.registered && !c.room?.private;
  if (c.passCalls.trySend(performance.now(), guestPublic)) c.send({ t: 'chat', text: CALL_TEXT, toTeam: true });
  return true;
}

/* the way the Throw key throws now (eggPlay.tsx eggThrowKey): the keys held, else the way you roll, else your end zone */
function keyDir(c: GameClient, me: BallView, keys: number): [number, number] | null {
  const kx = (keys & KEY_RIGHT ? 1 : 0) - (keys & KEY_LEFT ? 1 : 0), ky = (keys & KEY_DOWN ? 1 : 0) - (keys & KEY_UP ? 1 : 0);
  let d = unit(kx, ky) ?? (Math.hypot(me.vx, me.vy) > 1 ? unit(me.vx, me.vy) : null);
  if (!d && c.map && c.me) {
    const want = goalZoneTeam(c.map.def, c.me.team);
    const zs = c.map.features.filter((f) => f.type === 'endzone' && f.team === want);
    if (zs.length) d = unit(zs.reduce((a, f) => a + f.cx, 0) / zs.length - me.x, zs.reduce((a, f) => a + f.cy, 0) / zs.length - me.y);
  }
  return d;
}

const cache = new AimCache();
/* the line cut where a ball catches it, kept while the path and the catch tick stay the same */
let cut: { of: AimPath | null; k: number; path: AimPath | null } = { of: null, k: -1, path: null };
const cutAt = (a: AimPath, k: number) => (cut.of === a && cut.k === k ? cut.path! : (cut = { of: a, k, path: aimUntil(a, k) }).path!);

/* What the renderer draws this frame (DrawInput.eggUi), or undefined: nothing. The aim line while you hold the egg
   (Settings > Screen > Aim line), toward the mouse pointer (`pointer`, tiles) or as the Throw key would throw; the calls
   your team made in the last CALL_SHOW_MS, each on a teammate still on your team. Not in replays. `low`: Low quality
   (the line worked out again at most every AIM_LOW_GAP_MS while it changes). With the line: who the pass reaches and a
   moving teammate's lead point (eggAim.ts), from `balls` (the balls as drawn), every frame (a few microseconds).
   Teammates' aims (shared/teamAim.ts): yours goes out paced (the way you point; holding the egg, the way a throw goes),
   and each teammate's the room sent is drawn eased between its updates while `mateOn` (Settings > Screen > Teammates' aim). */
export function eggUiFrame(c: GameClient, me: BallView | undefined, pointer: Pos | null, keys: number, aimOn: boolean, hidden: (id: number) => boolean, low = false, balls?: Iterable<BallView>, mateOn = true): EggUiDraw | undefined {
  if (c.room?.mode !== 'egg') return undefined;
  const team = c.me?.team;
  const now = performance.now();
  const marks = c.passCalls.live && team !== undefined && team !== TEAM_SPEC ? c.passCalls.marks(now, (id) => c.teamOf(id) === team && !hidden(id)) : [];
  /* (from the moment the egg is drawn in your hand: the page's catch guess too, eggPlay.tsx eggInHandSeen) */
  const holding = !!me && eggInHandSeen(c);
  let aim = null, reach: EggUiDraw['reach'], lead: EggUiDraw['lead'];
  if (holding && aimOn && me) {
    const d = aimDir(me, pointer, keyDir(c, me, keys));
    if (d) aim = cache.get(me, d, () => c.eggPred.aim(me, d), now, low ? AIM_LOW_GAP_MS : 0);
    if (aim && d && balls && (team === TEAM_RED || team === TEAM_BLUE)) {
      const others: AimBall[] = [];
      for (const b of balls) {
        if (b.id === c.you || !(b.flags & BF_ALIVE) || !c.players.has(b.id)) continue;
        const t = c.teamOf(b.id);
        if (t === TEAM_RED || t === TEAM_BLUE) others.push({ id: b.id, x: b.x, y: b.y, vx: b.vx, vy: b.vy, team: t });
      }
      const r = aimReach(aim.pts, others, team);
      reach = { ...r, color: teamColor(r.who === 'enemy' ? (team === TEAM_RED ? TEAM_BLUE : TEAM_RED) : team) };
      lead = aimLead(me, d, others, team, r) ?? undefined;
    }
  } else if (cache.path) cache.reset();
  const onTeam = team === TEAM_RED || team === TEAM_BLUE;
  /* (your aim for your teammates: the pointer's way; holding the egg, else the Throw key's way. Nothing without a
     pointer off the egg, or popped) */
  if (c.taOn && me && onTeam && me.flags & BF_ALIVE) {
    const d = aimDir(me, pointer, holding ? keyDir(c, me, keys) : null);
    const b = c.aimSender.want(d ? quantAim(d[0], d[1]) : -1, holding, now);
    if (b >= 0) c.sendAim(b);
  }
  let mates: EggUiDraw['mates'];
  if (onTeam && (c.teamAims.size || c.aimSmooth.size)) {
    const show = new Map<number, number>();
    if (mateOn) for (const [id, b] of c.teamAims) if (id !== c.you && c.teamOf(id) === team && !hidden(id)) show.set(id, aimAngle(b));
    const holder = c.state.egg?.holder ?? 0, color = teamColor(team!);
    const drawn = c.aimSmooth.step(now, show);
    if (drawn.length) mates = drawn.map(([id, a, k]) => ({ id, a, k, carrier: id === holder, color }));
  }
  if (!aim && !marks.length && !mates) return undefined;
  /* (the line ends where a ball would catch it) */
  if (aim && reach && reach.who !== 'none') aim = cutAt(aim, reach.tick);
  return { aim, holding, reach, lead, mates, mine: team !== undefined ? teamColor(team) : undefined, calls: marks.length ? marks.map((m) => ({ id: m.id, k: (now - m.at) / CALL_SHOW_MS, color: teamColor(team!) })) : undefined };
}
