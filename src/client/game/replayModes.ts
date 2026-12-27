/* Mode objects in replays and clips (ReplayView, ClipPlayer, the home page clips): what the live game gets from its
 client-side prediction (game/eggPlay.tsx eggDraw, the puck's body in client.ts) worked out from the recording
 instead. The egg: who holds it comes from the recorded game state (GameState.egg), a loose egg is a ball in the
 frames (EGG_ID). The rally ball (PUCK_ID): its size from the map (Boostball's big ball, shared/minis/groupD.ts
 puckOpts), since a frame keeps only where it is. A recording without these (an old one, another mode) gets nothing. */
import { PHYS, PUCK_ID } from '../../shared/constants';
import { DISC, EGG, eggBankLive } from '../../shared/simData/eggball';
import type { MapDef } from '../../shared/map';
import { puckOpts } from '../../shared/minis/groupD';
import { discStallTicks } from '../../shared/modes';
import type { EggState } from '../../shared/simData/eggball';
import type { RoomSettings } from '../../shared/protocol';
import type { BallView } from './client';
import { setBallLook, type EggDraw } from './eggArt';

/* the egg (or Frisbee's disc) at a moment of the recording, for the renderer's `egg`; color: a team's (render.ts
   teamColor, passed in so this stays light) */
/* (egg: GameState.egg, or a clip frame's ClipState.egg; mode: the room's or map's; rules: a custom game's) */
export function replayEggDraw(e: EggState | undefined, mode: string | undefined, rules: RoomSettings['rules'] | undefined, tick: number, teamOf: (id: number) => number, color: (team: number) => string = () => ''): EggDraw | undefined {
  if (!e || (mode !== 'egg' && mode !== 'disc' && mode !== 'mini')) return undefined;
  setBallLook(!!e.hoop);
  const holder = e.holder ?? 0;
  if (e.disc) {
    const stall = holder && e.stall ? Math.max(0, Math.min(1, (e.stall - tick) / discStallTicks(rules))) : 0;
    const flying = !holder && e.thrower && tick - e.thrownAt < DISC.flightTicks;
    return { holder, hot: flying ? color(teamOf(e.thrower)) : '', disc: { stall, side: !holder && e.side ? color(e.side) : '' } };
  }
  const live = !holder && e.thrower && tick - e.thrownAt < EGG.interceptTicks;
  return { holder, hot: live ? color(teamOf(e.thrower)) : '', bank: (holder ? null : eggBankLive(e, tick)) ?? 0 };
}

/* the rally ball drawn at its map's size (a frame has no radius); other balls as they are */
export function puckView<B extends Pick<BallView, 'id'> & { r?: number }>(b: B, map: Pick<MapDef, 'mode' | 'mini'> | null | undefined): B {
  if (b.id !== PUCK_ID || b.r !== undefined) return b;
  const r = (puckOpts(map) as { radius?: number } | undefined)?.radius;
  return r && r !== PHYS.puckRadius ? { ...b, r } : b;
}
