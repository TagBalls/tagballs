/* Reaches the page predicts from its own constants (physFor(rules), constants.ts) that a room may play differently by
   its version: the Classic set's portal exit shove (portal-shove-4, RoomInfo.ps) and the Rolling Bomb's reach
   (bomb-reach-5, RoomInfo.br). A server before each says none and plays the old value: the page predicts that, so
   pages and rooms agree in mixed versions. */
import { PORTAL_SHOVE_BEFORE, ROLLING_BOMB_BEFORE } from '../../shared/constants';
import type { RoomInfo } from '../../shared/protocol';

type Reach = { portalShoveRadius: number; portalShoveImpulse: number; blastRadius: number };

/* phys as the room plays it (changed in place): a set that shoves (Classic) shoves PORTAL_SHOVE_BEFORE where the room
   says no ps (the TagBalls set has no shove either way); the Rolling Bomb reaches ROLLING_BOMB_BEFORE where it says no
   br */
export function roomReach<P extends Reach>(phys: P, room: Pick<RoomInfo, 'ps' | 'br'>): P {
  if (!room.ps && phys.portalShoveRadius > 0) Object.assign(phys, PORTAL_SHOVE_BEFORE);
  if (!room.br) Object.assign(phys, ROLLING_BOMB_BEFORE);
  return phys;
}
